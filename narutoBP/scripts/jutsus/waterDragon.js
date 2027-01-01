import * as mc from "@minecraft/server"
import { mountOf, startCooldown } from "./elements/base.js"
import { splash } from "./elements/splash.js"
import { chakraDownRate } from "../chakra.js"
import { tuneJutsu } from "../ninja/loadBalance.js"
import { absorb, absorberNear, absorbHit, hitKey, rememberCost } from "../ninja/absorb.js"
import { dealDamage } from "../ninja/combat.js"
import { announceJutsu } from "../ninja/jutsuEvents.js"
import { asReturned, attackerOf, fanOnPath, isGuarded, turnBack } from "../ninja/gunbai.js"
import { awayFromWave, waveAt } from "../ninja/repel.js"
import { msg, t } from "../ninja/text.js"
import { isUntouchable } from "../ninja/intangible.js"
import { isSealing, makeSeals, SEAL_TICKS } from "../ninja/seals.js"

// Jutsu do Dragão de Água: sai do chão em espiral em volta do jogador
// e depois é lançado na direção da mira.

//-----------------CONFIGURAÇÃO------------------------//
const ITEM = "fox:dragao_agua_item"
const ENTITY = "fox:dragao_agua"
const USE = { cost: 50, cooldown: 8, speed: 1.4, reach: 60, radius: 6 } // recarga em segundos, velocidade em blocos por tick, raio da explosão
const DAMAGE = { spiral: 1, lunge: 3, explosion: 5 }
tuneJutsu("dragao_agua_item", {
    chakra_cost: [USE, "cost"], cooldown_seconds: [USE, "cooldown", { max: 3600 }], bite_damage: [DAMAGE, "lunge"], explosion_damage: [DAMAGE, "explosion"],
    summon_damage_around: [DAMAGE, "spiral"], explosion_radius: [USE, "radius", { min: 1, max: 40 }], range: [USE, "reach", { min: 5, max: 100 }], speed: [USE, "speed", { min: 0.1, max: 5 }],
})

// Precisam bater com animation.dragao_agua.surgir (resource pack)
const SPIRAL = { ticks: 45, laps: 2, radius: 2.5, startHeight: -2.8, endHeight: 2.8 }

const WATER_COLOR = { red: 0.35, green: 0.75, blue: 1 }
const inUse = new Set() // ids dos jogadores com um dragão ativo
rememberCost({ item: "dragao_agua_item", get cost() { return USE.cost } })

//-----------------AUXILIARES------------------------//
const addVec = (a, b, scale = 1) => ({ x: a.x + b.x * scale, y: a.y + b.y * scale, z: a.z + b.z * scale })
const up = (pos, y) => ({ x: pos.x, y: pos.y + y, z: pos.z })

function normalize(v) {
    const scaleSize = Math.hypot(v.x, v.y, v.z) || 1
    return { x: v.x / scaleSize, y: v.y / scaleSize, z: v.z / scaleSize }
}

function effect(dim, name, pos, scaleSize = 1, dir) {
    const vars = new mc.MolangVariableMap()
    vars.setFloat("variable.tam", scaleSize)
    vars.setColorRGB("variable.cor", WATER_COLOR)
    if (dir) {
        vars.setFloat("variable.dx", dir.x)
        vars.setFloat("variable.dy", dir.y)
        vars.setFloat("variable.dz", dir.z)
    }
    // falha em chunk não carregado; é só visual
    try { dim.spawnParticle(name, pos, vars) } catch { }
}

function sound(dim, name, pos, volume = 1.5, pitch = 1) {
    try { dim.playSound(name, pos, { volume, pitch }) } catch { }
}

function shakeCamera(player, strength, seconds) {
    try { player.runCommand(`camerashake add @a[r=30] ${strength} ${seconds} positional`) } catch { }
}

function canHurt(target, owner) {
    const player = attackerOf(owner) // devolvido pela Gunbai, ele é de quem o devolveu
    return target.isValid() && !isUntouchable(target) && target.id !== player.id && target.id !== mountOf(player) && target.hasComponent("minecraft:health")
}

function hurt(player, target, damage, dir, knockback, height) {
    const attacker = attackerOf(player), guarded = isGuarded(target, "dragao_agua_item", attacker)
    if (absorbHit(target, "dragao_agua_item", attacker)) return
    dealDamage(player, target, damage, "dragao_agua_item")
    if (guarded) return // o golpe voltou
    try {
        target.extinguishFire()
        target.applyKnockback(dir.x, dir.z, knockback, height)
    } catch { } // o alvo pode ter morrido ou não aceitar empurrão
}

function pushAway(player, center, radius, damage, knockback, height) {
    for (const target of player.dimension.getEntities({ location: center, maxDistance: radius })) {
        if (!canHurt(target, player)) continue
        const dir = normalize({ x: target.location.x - center.x, y: 0, z: target.location.z - center.z })
        hurt(player, target, damage, dir, knockback, height)
    }
}

const yawOf = (dir) => Math.atan2(-dir.x, dir.z) * 180 / Math.PI

// Ponto que a mira está tocando (bloco ou entidade)
function aimPoint(player) {
    const eyes = player.getHeadLocation()
    const dir = player.getViewDirection()
    const options = { maxDistance: USE.reach }
    const entity = player.dimension.getEntitiesFromRay(eyes, dir, options).find(r => canHurt(r.entity, player))
    const blockEntity = player.dimension.getBlockFromRay(eyes, dir, { ...options, includePassableBlocks: false })
    const blockDist = blockEntity ? Math.hypot(...["x", "y", "z"].map(e => blockEntity.block.location[e] + 0.5 - eyes[e])) : USE.reach
    return addVec(eyes, dir, Math.min(entity?.distance ?? USE.reach, blockDist))
}

//-----------------FASE 1: ESPIRAL------------------------//
// Repete a conta da animação para soltar água onde a cabeça está
function headPosition(center, front, t) {
    const p = t / SPIRAL.ticks
    const angle = (p - 1) * SPIRAL.laps * Math.PI * 2
    const side = Math.cos(angle) * SPIRAL.radius
    const progressRatio = Math.sin(angle) * SPIRAL.radius
    return {
        x: center.x - front.z * side + front.x * progressRatio,
        y: center.y + 0.8 + SPIRAL.startHeight + (SPIRAL.endHeight - SPIRAL.startHeight) * p,
        z: center.z + front.x * side + front.z * progressRatio,
    }
}

function spiralStep(player, dragon, t) {
    const dim = player.dimension
    const center = player.location
    const aim = player.getViewDirection()
    const front = normalize({ x: aim.x, y: 0, z: aim.z })
    // acompanha o jogador e a mira: a última volta sempre termina apontada para frente
    dragon.teleport(center, { dimension: dim, rotation: { x: 0, y: yawOf(front) } })

    const head = headPosition(center, front, t)
    if (head.y > center.y) {
        effect(dim, "fox:da_gotas", head, 0.6)
        if (t % 2 === 0) effect(dim, "fox:da_espuma", head, 0.6)
    } else if (t % 2 === 0) {
        // ainda embaixo da terra: a água espirra acompanhando a volta
        effect(dim, "fox:da_jato", { ...head, y: center.y }, 0.7)
    }
    if (t % 9 === 0) {
        effect(dim, "fox:fx_onda", up(center, 0.1), 0.55)
        sound(dim, "random.splash", center, 1.2, 0.7 + t / 90)
        shakeCamera(player, 0.25, 0.5)
    }
    if (t % 12 === 6) {
        effect(dim, "fox:da_bolhas", center, 1)
        pushAway(player, center, 4, DAMAGE.spiral, 1.2, 0.4)
    }
}

//-----------------FASE 2: INVESTIDA------------------------//
function launch(player, dragon) {
    const dim = player.dimension
    const origin = up(player.location, 2)
    const dir = normalize(addVec(aimPoint(player), origin, -1))
    dragon.setProperty("fox:inclinacao", Math.asin(dir.y) * 180 / Math.PI)
    dragon.setProperty("fox:lancado", true)

    for (const [progressRatio, scaleSize] of [[2, 1.6], [4, 1.1], [6, 0.7]]) effect(dim, "fox:da_anel", addVec(origin, dir, progressRatio), scaleSize, dir)
    effect(dim, "fox:da_coroa", player.location, 1)
    sound(dim, "item.trident.riptide_3", origin, 2, 0.8)
    sound(dim, "mob.enderdragon.growl", origin, 1, 1.5)
    shakeCamera(player, 0.9, 0.4)
    return { pos: origin, dir, traveled: 0, hitTargets: new Set() }
}

// Devolve true quando o dragão bate em algo ou chega ao alcance máximo
function chargeStep(player, dragon, flight, t) {
    const dim = dragon.dimension
    const snout = addVec(flight.pos, flight.dir, 2)

    // atravessa inimigos: cada um só é atingido uma vez por voo
    const near = dim.getEntities({ location: snout, maxDistance: 3 })
    const inFront = dim.getEntitiesFromRay(flight.pos, flight.dir, { maxDistance: USE.speed + 2 }).map(r => r.entity)
    for (const target of [...near, ...inFront]) {
        if (flight.hitTargets.has(target.id) || !canHurt(target, player)) continue
        flight.hitTargets.add(target.id)
        hurt(player, target, DAMAGE.lunge, flight.dir, 2.5, 0.5)
        effect(dim, "fox:da_coroa", target.location, 0.7)
        sound(dim, "random.splash", target.location, 2, 0.8)
    }

    const impactHit = dim.getBlockFromRay(flight.pos, flight.dir, { maxDistance: USE.speed + 2, includePassableBlocks: false })
    if (impactHit || flight.traveled >= USE.reach) {
        explode(player, dim, snout, flight.dir)
        return true
    }

    flight.pos = addVec(flight.pos, flight.dir, USE.speed)
    flight.traveled += USE.speed
    // o centro do modelo fica cerca de 1 bloco acima da origem dele
    dragon.teleport(up(flight.pos, -1), { rotation: { x: 0, y: yawOf(flight.dir) } })

    effect(dim, "fox:da_gotas", flight.pos, 1)
    effect(dim, "fox:da_espuma", addVec(flight.pos, flight.dir, -3), 1.1)
    if (t % 4 === 0) effect(dim, "fox:da_anel", flight.pos, 0.9, flight.dir)
    if (t % 6 === 0) sound(dim, "random.swim", flight.pos, 2, 0.6)
    return false
}

function explode(player, dim, pos, dir) {
    effect(dim, "fox:da_anel", pos, 2, dir)
    splash(dim, pos, 3.4)
    sound(dim, "random.explode", pos, 2, 1.3)
    sound(dim, "item.trident.thunder", pos, 1, 1.4)
    if (!player.isValid()) return
    shakeCamera(player, 1.4, 0.6)
    if (player.dimension.id === dim.id) pushAway(player, pos, USE.radius, DAMAGE.explosion, 2, 0.8)
}

//-----------------USO DO ITEM------------------------//
// Primeiro os selos de mão, e o dragão sai do chão quando eles acabam
function cast(player) {
    const { id } = player
    inUse.add(id)
    announceJutsu(player, "dragao_agua_item", "start")
    chakraDownRate(player, USE.cost)
    startCooldown(player, "dragao_agua", USE.cooldown, USE.cooldown !== 8)
    makeSeals(player)
    mc.system.runTimeout(() => {
        try {
            if (player.isValid() && player.getComponent("minecraft:health").currentValue > 0) return summon(player)
        } catch (error) {
            console.warn(`[water dragon] ${error}`)
        }
        inUse.delete(id)
    }, SEAL_TICKS)
}

function summon(player) {
    const id = player.id
    const dragon = player.dimension.spawnEntity(ENTITY, player.location)
    player.playAnimation("animation.dragao_agua.invocar", { blendOutTime: 0.3 })
    sound(player.dimension, "mob.elderguardian.curse", player.location, 0.6, 1.4)
    effect(player.dimension, "fox:da_jato", player.location, 1.5)

    let t = 0
    let flight
    const interval = mc.system.runInterval(() => {
        let ended = true
        try {
            const isAlive = player.isValid() && player.getComponent("minecraft:health").currentValue > 0
            const at = flight?.pos ?? dragon.location, absorber = absorberNear(player.dimension, at, id, 1.5)
            if (absorber) absorb(absorber, hitKey(player, "dragao_agua_item"), "dragao_agua_item", USE.cost, at, player) // Caminho Preta
            else if (isAlive && dragon.isValid()) {
                if (t < SPIRAL.ticks) {
                    spiralStep(player, dragon, t)
                    ended = false
                } else {
                    flight ??= launch(player, dragon)
                    const wave = waveAt(player.dimension, flight.pos, id, 2) // uma onda que repele joga o dragão para longe
                    if (wave && wave !== flight.turned) {
                        flight.turned = wave
                        flight.dir = awayFromWave(wave, flight.pos)
                    }
                    const shooter = flight.back?.by ?? player, guard = fanOnPath(player.dimension, flight.pos, flight.dir, USE.speed + 2, shooter, 1.5, "dragao_agua_item")
                    if (guard) { // a Gunbai o devolve inteiro
                        flight.back = turnBack(guard, player, shooter, flight.pos, flight.dir)
                        flight.traveled = 0
                        flight.hitTargets.clear()
                        dragon.setProperty("fox:inclinacao", Math.asin(Math.max(-1, Math.min(1, flight.dir.y))) * 180 / Math.PI)
                    }
                    ended = asReturned(flight.back, () => chargeStep(player, dragon, flight, t))
                }
                t++
            }
        } catch (error) {
            // comum quando o dragão entra em um chunk não carregado
            console.warn(`[water dragon] ${error}`)
        }
        if (!ended) return
        mc.system.clearRun(interval)
        inUse.delete(id)
        if (dragon.isValid()) dragon.remove()
    })
}

mc.world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
    if (itemStack.typeId !== ITEM || inUse.has(source.id) || isSealing(source) || source.getItemCooldown("dragao_agua") > 0) return
    if (source.getProperty("fox:chakra") < USE.cost) {
        source.sendMessage(msg("§c", t("error.low_chakra", USE.cost)))
        return
    }
    cast(source)
})
