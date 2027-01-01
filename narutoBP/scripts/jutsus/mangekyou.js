import * as mc from "@minecraft/server"
import { chakraDownRate } from "../chakra.js"
import { addVec, aimPoint, canHurt, effect, endedAbsorbed, hurt, normalize, register, sound, startUseCooldown, targetsIn, up } from "./elements/base.js"
import { pull } from "./rinnegan.js"
import { openPocket, POCKET, pocketReady, sendToPocket } from "./pocket.js"
import { canVanish, SELF, takeOver, UNBREAKABLE, vanish } from "./selfKamui.js"
import { absorbHit } from "../ninja/absorb.js"
import { dealExact } from "../ninja/combat.js"
import { asReturned, fanOnPath, turnBack } from "../ninja/gunbai.js"
import { intangiblePlayers, isHidden, isIntangible, startIntangible, stopIntangible } from "../ninja/intangible.js"
import { mangekyouName, mangekyouOf } from "../ninja/playerData.js"
import { bodyOf, heightOf as sizeOf, isGiant, widthOf } from "../ninja/strength.js"
import { moveDirection } from "../ninja/superJump.js"
import { fail, msg, t } from "../ninja/text.js"

// Jutsus dos mangekyous. Cada um aparece na segunda hotbar só com o olho certo ativo: está em FORM_JUTSUS (config.js).
const missingEye = (player, id) => mangekyouOf(player) === id ? undefined : fail("needs_mangekyou", mangekyouName(id))
const heightOf = target => Math.max(0.6, target.getHeadLocation().y - target.location.y + 0.2)
const middleOf = target => up(target.location, heightOf(target) / 2)
const isAlive = target => target.isValid() && target.getComponent("minecraft:health")?.currentValue > 0

//-----------------AMATERASU (SASUKE)------------------------//
// Um projétil de chamas negras, que água, chuva e leite não apagam. O dano é sempre este: nem os atributos de quem usa nem
// a defesa do alvo mudam nada. burn: segundos queimando, 0 = até o alvo morrer. every: segundos entre as queimadas.
// radius: a que distância do projétil ele pega nos inimigos. speed: blocos por tick
const BLACK_FIRE = { damage: 5, burn: 15, every: 1, reach: 40, radius: 3, speed: 4 }
const burning = new Map() // id do alvo -> { target, player, until, next }
export const putOutBlackFire = target => burning.delete(target.id)

// Quem está perto do projétil e sem parede no meio. Os gigantes contam pelo corpo, e não pelo centro
function* nearFlame(player, dim, point) {
    const found = new Set()
    for (const target of dim.getEntities({ location: point, maxDistance: BLACK_FIRE.radius + 32 })) {
        if (!canHurt(target, player)) continue
        const body = bodyOf(target), feet = body.location, height = sizeOf(body)
        if (found.has(body.id)) continue
        const nearest = { ...feet, y: Math.max(feet.y, Math.min(feet.y + height, point.y)) }, gap = addVec(nearest, point, -1)
        const distance = Math.hypot(gap.x, gap.y, gap.z) - (isGiant(body) ? widthOf(body) / 2 : 0)
        if (distance > BLACK_FIRE.radius) continue
        if (distance > 1 && dim.getBlockFromRay(point, normalize(addVec(up(nearest, nearest.y === feet.y ? 0.5 : 0), point, -1)), { maxDistance: distance - 0.5, includePassableBlocks: false })) continue
        found.add(body.id)
        yield body
    }
}

function setAlight(player, target) {
    const now = mc.system.currentTick, { burn } = BLACK_FIRE, before = burning.get(target.id)
    burning.set(target.id, { target, player, until: burn ? now + burn * 20 : Infinity, next: before?.next ?? now })
    effect(target.dimension, "fox:mk_estouro", middleOf(target), heightOf(target))
    sound(target.dimension, "fire.ignite", target.location, 1.6, 0.6)
}

register({
    item: "mk_amaterasu", cost: 60, cooldown: 20, noSeals: true,
    settings: {
        damage_per_burn: [BLACK_FIRE, "damage"], burning_seconds: [BLACK_FIRE, "burn", { max: 3600 }],
        seconds_between_burns: [BLACK_FIRE, "every", { min: 0.5, max: 60 }], range: [BLACK_FIRE, "reach", { min: 3, max: 100 }],
        hit_distance_from_projectile: [BLACK_FIRE, "radius", { min: 0.5, max: 15 }], speed: [BLACK_FIRE, "speed", { min: 0.5, max: 10 }],
    },
    prepare: player => missingEye(player, "sasuke") ?? {},
    *execute(player) {
        const dim = player.dimension, dir = { ...player.getViewDirection() }, caught = new Set()
        let pos = addVec(player.getHeadLocation(), dir, 0.5), left = BLACK_FIRE.reach, back // back: voltou com a Gunbai
        sound(dim, "respawn_anchor.charge", pos, 1.2, 0.5)
        sound(dim, "mob.blaze.shoot", pos, 1.8, 0.5)
        while (left > 0) {
            for (let moved = 0; moved < BLACK_FIRE.speed && left > 0; moved++) { // bloco a bloco, para não pular ninguém
                const step = Math.min(1, left, BLACK_FIRE.speed - moved), shooter = back?.by ?? player, guard = fanOnPath(dim, pos, dir, step, shooter, BLACK_FIRE.radius, "mk_amaterasu")
                if (guard) {
                    back = turnBack(guard, player, shooter, pos, dir)
                    left = BLACK_FIRE.reach
                    caught.clear()
                }
                if (dim.getBlockFromRay(pos, dir, { maxDistance: step + 0.3, includePassableBlocks: false })) left = 0
                else {
                    pos = addVec(pos, dir, step)
                    left -= step
                }
                if (BLACK_FIRE.reach - left > 2) effect(dim, "fox:mk_rastro", pos, 1, dir) // colado no rosto, taparia a tela
                if (endedAbsorbed()) return // Caminho Preta
                for (const target of asReturned(back, () => [...nearFlame(player, dim, pos)])) {
                    if (caught.has(target.id)) continue
                    // depois do primeiro, ainda anda um pouco: pega quem está junto dele, e acaba
                    if (!caught.size) left = Math.min(left, BLACK_FIRE.radius)
                    caught.add(target.id)
                    setAlight(back?.by ?? player, target)
                }
            }
            effect(dim, "fox:mk_bola", pos, 1, dir)
            if (left > 0) yield 1
        }
        effect(dim, "fox:mk_impacto", pos, BLACK_FIRE.radius)
        sound(dim, "mob.blaze.shoot", pos, 1.6, 0.4)
    },
})

function burn(id, flame) {
    const { target, player, until } = flame, now = mc.system.currentTick
    if (!player.isValid() || !isAlive(target) || now >= until) {
        burning.delete(id)
        if (target.isValid()) effect(target.dimension, "fox:mk_cinza", middleOf(target), heightOf(target))
        return
    }
    if (absorbHit(target, "mk_amaterasu", player)) return burning.delete(id) // o Caminho Preta apaga as chamas
    if (now >= flame.next) {
        flame.next = now + Math.round(BLACK_FIRE.every * 20)
        dealExact(player, target, BLACK_FIRE.damage, "mk_amaterasu")
        sound(target.dimension, "random.fizz", target.location, 0.5, 0.5)
        if (!isAlive(target)) return
    }
    if (now % 3 === 0) for (const name of ["mk_chama", "mk_lingua", "mk_brasa"]) effect(target.dimension, `fox:${name}`, target.location, heightOf(target))
    if (now % 20 === 0) sound(target.dimension, "fire.fire", target.location, 1.2, 0.6)
}

//-----------------KAMUI (OBITO)------------------------//
// Toque: suga quem está na frente para o olho e manda para outra dimensão (pocket.js). Segurado: suga o próprio corpo (selfKamui.js)
const VORTEX = { reach: 14, spread: 0.7, ticks: 50, strength: 1.5, swallow: 2.3, giantDamage: 15, wait: 60 }
// Agachado: nada acerta o jogador, e ele atravessa paredes. chakra: por segundo. walls: blocos de parede que dá para atravessar
const GHOST = { chakra: 15, seconds: 10, cooldown: 8, walls: 4 }
const NAME = "mk_kamui_intangivel" // a recarga da intangibilidade é separada da do vórtice

// Chefes, o susanoo, quem está montado ou carregando alguém: grandes demais para passar
const GIANTS = new Set(["minecraft:ender_dragon", "minecraft:wither", "fox:shukaku", "fox:kurama", "fox:susanoo_perfeito", "fox:shukaku_tanuki", "fox:boneco_treino"])
const resists = target => GIANTS.has(target.typeId) || target.matches({ families: ["bijuus"] }) || !!target.getComponent("minecraft:riding")
    || (target.getComponent("minecraft:rideable")?.getRiders?.() ?? []).length > 0

const PULLING = "fox:kamui" // liga a distorção no olho direito (animations/jogador/kamui.animation.json, no resource pack)

// Um ponto na frente do olho direito, acompanhando o giro e a inclinação da cabeça
function rightEye(player) {
    const { x: pitch, y: yaw } = player.getRotation(), a = pitch * Math.PI / 180, b = yaw * Math.PI / 180
    const above = { x: -Math.sin(b) * Math.sin(a), y: Math.cos(a), z: Math.cos(b) * Math.sin(a) }, right = { x: -Math.cos(b), y: 0, z: -Math.sin(b) }
    const neck = up(player.getHeadLocation(), -0.21)
    return addVec(addVec(addVec(neck, above, 0.23), right, 0.09), player.getViewDirection(), 0.7)
}

function* kamui(player, _, charge) {
    player.setProperty(PULLING, true)
    openPocket()
    try {
        for (let tick = 0; charge.holding(); tick++) {
            if (mangekyouOf(player) !== "obito") return
            if (tick >= SELF.hold) {
                if (!canVanish(player)) break
                player.setProperty(PULLING, false)
                charge.cooldown = 0 // a recarga começa quando ele voltar
                return yield* vanish(player, rightEye)
            }
            if (tick % 4 === 0) effect(player.dimension, "fox:mk_puxo", rightEye(player), 1)
            yield 1
        }
        yield* pullAhead(player)
    } finally {
        if (player.isValid()) player.setProperty(PULLING, false)
    }
}

// Sair do mundo no meio da sucção não pode deixar a distorção no rosto
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => {
    if (player.getProperty(PULLING)) player.setProperty(PULLING, false)
})

function* pullAhead(player) {
    const caught = new Set(), giants = new Set(), departure = player.dimension.id
    openPocket()
    sound(player.dimension, "beacon.activate", player.location, 1.5, 0.5)
    // se a outra dimensão ainda estava carregando no fim, quem já foi pego é puxado por mais um pouco, até passar
    let end = VORTEX.ticks
    for (let tick = 0; tick < end; tick += 2) {
        if (tick + 2 >= VORTEX.ticks && end === VORTEX.ticks && caught.size && !pocketReady()) end += VORTEX.wait
        if (tick >= VORTEX.ticks && !caught.size) return
        const dim = player.dimension, eyes = player.getHeadLocation(), aim = player.getViewDirection()
        if (dim.id !== departure || !mangekyouOf(player)) return
        const eye = rightEye(player), mouth = addVec(eye, aim, 1)
        if (tick % 4 === 0) effect(dim, "fox:mk_puxo", eye, 1)
        if (tick % 16 === 0) sound(dim, "mob.enderdragon.flap", mouth, 1.4, 0.5)
        for (const target of targetsIn(player, dim, eyes, VORTEX.reach)) {
            const body = middleOf(target), d = addVec(body, eyes, -1), distance = Math.hypot(d.x, d.y, d.z), dir = normalize(d)
            if (!caught.has(target.id)) {
                const ahead = dir.x * aim.x + dir.y * aim.y + dir.z * aim.z > VORTEX.spread
                if (tick >= VORTEX.ticks || !ahead || dim.getBlockFromRay(eyes, dir, { maxDistance: Math.max(0.1, distance - 0.8), includePassableBlocks: false })) continue
            }
            if (resists(target)) {
                if (giants.has(target.id)) continue
                giants.add(target.id)
                hurt(player, target, VORTEX.giantDamage)
                effect(dim, "fox:mk_engole", body, heightOf(target) * 0.6)
                continue
            }
            caught.add(target.id)
            effect(dim, "fox:mk_traco", body, 1, normalize(addVec(eye, body, -1)))
            if (distance > VORTEX.swallow) pull(target, addVec(mouth, { x: 0, y: -heightOf(target) / 2, z: 0 }), VORTEX.strength)
            else if (sendToPocket(target)) {
                caught.delete(target.id)
                effect(dim, "fox:mk_engole", body, heightOf(target) * 0.7)
                sound(dim, "mob.endermen.portal", body, 1.4, 0.5)
            }
        }
        yield 2
    }
}

register({
    item: "mk_kamui", cost: 60, cooldown: 25, noSeals: true,
    settings: {
        range: [VORTEX, "reach", { min: 3, max: 40 }], suction_seconds: [VORTEX, "ticks", { min: 0.5, max: 20, x: 20 }],
        damage_to_giants: [VORTEX, "giantDamage"], player_trapped_seconds: [POCKET, "seconds", { min: 1, max: 600 }],
        intangible_chakra_cost_per_second: [GHOST, "chakra"], intangible_max_seconds: [GHOST, "seconds", { min: 1, max: 600 }],
        intangible_cooldown_seconds: [GHOST, "cooldown", { max: 3600 }], intangible_wall_blocks: [GHOST, "walls", { max: 16, integer: true }],
        vanish_hold_seconds: [SELF, "hold", { min: 0.5, max: 10, x: 20 }], vanish_chakra_cost_per_second: [SELF, "chakra"],
        vanish_cooldown_seconds: [SELF, "cooldown", { max: 3600 }], vanish_cross_blocks: [SELF, "walls", { max: 1, integer: true }],
    },
    prepare: player => missingEye(player, "obito"),
    holdable: true, takeOver,
    execute: kamui,
    sneakUse(player) {
        if (isIntangible(player)) return solidify(player)
        const error = missingEye(player, "obito")?.error ?? (player.getProperty("fox:chakra") <= GHOST.chakra ? t("error.low_chakra", GHOST.chakra) : undefined)
        if (error) return player.sendMessage(msg("§c", error))
        if (player.getComponent("minecraft:riding")) return
        startIntangible(player, GHOST.seconds * 20)
        sound(player.dimension, "mob.endermen.portal", player.location, 0.8, 0.5)
    },
    sneakItem: NAME,
})

function solidify(player) {
    if (!stopIntangible(player) || !player.isValid()) return
    startUseCooldown(player, NAME, GHOST.cooldown)
    player.onScreenDisplay.setActionBar(msg("§7", t("kamui.solid")))
    sound(player.dimension, "mob.endermen.portal", player.location, 0.6, 1.3)
}

// Atacar exige um corpo sólido: qualquer golpe ou jutsu acaba com a intangibilidade
mc.world.afterEvents.entityHitEntity.subscribe(({ damagingEntity }) => {
    if (isIntangible(damagingEntity) && !isHidden(damagingEntity)) solidify(/** @type {mc.Player} */ (damagingEntity))
}, { entityTypes: ["minecraft:player"] })
mc.world.afterEvents.itemUse.subscribe(({ source, itemStack: { typeId } }) => {
    const ownToggle = typeId === "fox:mk_kamui" && source.isSneaking
    if (isIntangible(source) && !isHidden(source) && typeId.startsWith("fox:") && typeId !== "fox:pergaminho" && !ownToggle) solidify(source)
})

const isFree = block => block.isAir || block.isLiquid

// Andando contra uma parede: aparece do outro lado, se houver espaço para o corpo dentro do alcance
function crossWall(player) {
    const dir = moveDirection(player)
    if (!GHOST.walls || !dir.x && !dir.z) return
    const dim = player.dimension, feet = player.location
    // só o que barra a cabeça é parede: um degrau se sobe pulando
    if (!dim.getBlockFromRay(up(feet, 1.5), { ...dir, y: 0 }, { maxDistance: 0.7, includePassableBlocks: false })) return
    let inside = false
    for (let step = 0.5; step <= GHOST.walls + 1.2; step += 0.5) {
        const spot = { x: Math.floor(feet.x + dir.x * step) + 0.5, y: feet.y, z: Math.floor(feet.z + dir.z * step) + 0.5 }
        const blocks = [up(spot, 0.1), up(spot, 1.1), up(spot, 1.75)].map(pos => dim.getBlock(pos))
        if (blocks.some(block => !block || UNBREAKABLE.has(block.typeId))) return
        if (!blocks.every(isFree)) { inside = true; continue }
        if (!inside) continue
        player.teleport(spot, { keepVelocity: true })
        return sound(dim, "mob.endermen.portal", spot, 0.4, 0.7)
    }
}

function stayIntangible({ player, since, until }) {
    const age = mc.system.currentTick - since
    if (!player.isValid() || !isAlive(player)) return stopIntangible(player)
    if (age >= until - since || mangekyouOf(player) !== "obito" || player.getComponent("minecraft:riding")) return solidify(player)
    if (age % 20 === 0) {
        if (player.getProperty("fox:chakra") <= GHOST.chakra) return solidify(player)
        if (GHOST.chakra) chakraDownRate(player, GHOST.chakra)
        player.onScreenDisplay.setActionBar(msg("§5", t("kamui.intangible", Math.ceil((until - since - age) / 20))))
    }
    if (age % 4 === 0) crossWall(player)
}

mc.system.runInterval(() => {
    for (const [id, flame] of burning) {
        try { burn(id, flame) } catch (error) {
            burning.delete(id)
            console.warn(`[mk_amaterasu] ${error}`)
        }
    }
    for (const ghost of intangiblePlayers()) {
        if (ghost.hidden) continue // esse é do selfKamui.js
        try { stayIntangible(ghost) } catch (error) { console.warn(`[mk_kamui] ${error}`) }
    }
})
