import * as mc from "@minecraft/server"
import { addVec, aimedTarget, aimPoint, canHurt, distanceBetween, effect, frontOf, groundAt, hurt, normalize, projectileJutsu, register, shakeCamera, shove, paralyze, sound, targetsIn, up, yawOf, grabStopped, isAbsorbed, overpower, priceAgainst, spendMore } from "./base.js"
import { chakraDownRate, rechargeBlocked } from "../../chakra.js"
import { lockMovement } from "../../ninja/inputLock.js"
import { asReturned } from "../../ninja/gunbai.js"
import { blockHit, isShielded, lowerShield, raiseShield } from "../../ninja/shield.js"
import { forgetWood, isBroken, trackWood } from "../../ninja/woodLife.js"
import { isHidden } from "../../ninja/intangible.js"
import { inSusanoo } from "../../ninja/perfectSusanoo.js"
import { heightOf, holdStill, isGiant, isRidden, stun, widthOf } from "../../ninja/strength.js"
import { fail, msg, t as text } from "../../ninja/text.js"

// Mokuton: elemento raro da roleta (a chance está em ninja/birth.js).

const isPlayer = entity => entity instanceof mc.Player
const pitchOf = dir => Math.asin(Math.max(-1, Math.min(1, dir.y))) * 180 / Math.PI
const isFree = (dim, pos) => { try { const block = dim.getBlock(pos); return !block || block.isAir || block.isLiquid } catch { return true } }

function chips(dim, pos, size = 1) {
    effect(dim, "fox:mo_lascas", pos, size)
}

//-----------------MOKURYUU: O DRAGÃO QUE PRENDE E DRENA------------------------//
// flightTicks: por quanto tempo ele persegue. speed em blocos por tick. As distâncias de COIL são as da animação
// "enrolar" (animations/jutsus/mokuton.animation.json), no tamanho 1: cabeça 1,75 bloco à frente do alvo e 1,1 acima dos pés.
const DRAGON = {
    bite: 4, life: 20, holdTicks: 160, flightTicks: 120, speed: 0.75, reach: 32,
    drain: 40, transformedPercent: 200, mobDamage: 2, mobChakra: 10,
}
const COIL = { ahead: 1.75, above: 1.125, height: 1.8 }
// O dragão tem o tamanho de quem ele prende. Nos gigantes, enrola 60% da altura, ou mais se a largura pedir
const dragonSize = target => Math.min(18, isGiant(target) ? Math.max(heightOf(target) * 0.6, widthOf(target) * 1.25) / COIL.height : Math.max(0.7, heightOf(target) / COIL.height))
register({
    item: "mokuton_dragao",
    settings: {
        bite_damage: [DRAGON, "bite"], dragon_health: [DRAGON, "life", { min: 1 }], hold_duration_seconds: [DRAGON, "holdTicks", { min: 0.5, max: 60, x: 20 }],
        chase_duration_seconds: [DRAGON, "flightTicks", { min: 0.5, max: 20, x: 20 }], speed: [DRAGON, "speed", { min: 0.1, max: 3 }], range: [DRAGON, "reach", { min: 2, max: 64 }],
        chakra_drain_per_second: [DRAGON, "drain"], drain_percent_against_transformed: [DRAGON, "transformedPercent"],
        damage_per_second_without_chakra: [DRAGON, "mobDamage"], chakra_gain_per_second_from_mobs: [DRAGON, "mobChakra"],
    },
    cost: 60, cooldown: 25, gesture: "chao",
    prepare(player) {
        const target = aimedTarget(player, DRAGON.reach, 3, near => near.typeId !== "fox:dragao_madeira" && near.typeId !== "fox:arvore_flor")
        if (!target) return fail("aim_target", DRAGON.reach)
        const { extra, error } = priceAgainst(player, this.cost, target)
        return error ? { error } : { target, extra }
    },
    *execute(player, { target, extra }) {
        if (extra) spendMore(player, extra)
        yield 2
        if (!target.isValid()) return
        const size = dragonSize(target)
        const dim = player.dimension, front = frontOf(player)
        const start = up(addVec(player.location, front, 2), 0.3)
        effect(dim, "fox:te_pedras", start, 1.4)
        effect(dim, "fox:mo_fumaca", start, 2.6)
        chips(dim, up(start, 0.5), 1.4)
        sound(dim, "dig.wood", start, 3, 0.5)
        sound(dim, "mob.enderdragon.growl", start, 1.2, 1.3)
        shakeCamera(player, 0.4, 0.5)
        const dragon = dim.spawnEntity("fox:dragao_madeira", start), { id } = dragon
        trackWood(dragon, player, DRAGON.life, () => {
            if (!dragon.isValid()) return
            chips(dim, up(dragon.location, 0.5), 0.8)
            sound(dim, "dig.wood", dragon.location, 2, 0.8)
        })
        try {
            if (yield* chase(player, dragon, target, front, size)) yield* squeeze(player, dragon, target, size)
        } finally {
            forgetWood(id)
            if (dragon.isValid()) {
                const pos = dragon.location, back = yawVector(dragon)
                for (let i = 0; i < 6; i++) chips(dim, addVec(up(pos, 0.6 * size), back, i * 1.1 * size), 1.2 * Math.min(3, size))
                sound(dim, "mob.zombie.woodbreak", pos, 1, 0.8)
                dragon.remove()
            }
        }
    },
})
const yawVector = entity => { const a = entity.getRotation().y * Math.PI / 180; return { x: -Math.sin(a), y: 0, z: Math.cos(a) } }
const centerOf = target => up(target.location, isGiant(target) ? heightOf(target) / 2 : (target.getHeadLocation().y - target.location.y) * 0.65)

// Persegue o alvo; contorna paredes por cima, e desiste se não achar caminho. Devolve true se alcançou
function* chase(player, dragon, target, front, size) {
    const dim = dragon.dimension
    let pos = up(dragon.location, 0.5), dir = normalize({ x: front.x, y: 1.4, z: front.z }), stuck = 0
    const near = isGiant(target) ? Math.max(5, widthOf(target) / 2) : 1.8
    for (let t = 0; t < DRAGON.flightTicks; t++) {
        const grown = 1 + (size - 1) * Math.min(1, t / 24) // sai do chão pequeno e cresce no caminho
        if (isBroken(dragon) || !target.isValid() || target.dimension.id !== dim.id || player.dimension.id !== dim.id) return false
        const reachable = canHurt(target, player) // intangível: segue reto até ele voltar
        const toward = addVec(centerOf(target), pos, -1), distance = Math.hypot(toward.x, toward.y, toward.z)
        if (reachable && distance < near) return true
        // vira cada vez mais depressa, para não ficar dando voltas em torno do alvo
        if (reachable) dir = normalize(addVec(dir, normalize(toward), Math.min(1.2, 0.1 + t * 0.012)))
        const wall = dim.getBlockFromRay(pos, dir, { maxDistance: DRAGON.speed + 0.8, includePassableBlocks: false })
        if (wall) {
            if (++stuck > 14) return false
            dir = normalize({ x: dir.x * 0.2, y: 1, z: dir.z * 0.2 })
            effect(dim, "fox:te_poeira", pos, 0.8)
            if (dim.getBlockFromRay(pos, dir, { maxDistance: DRAGON.speed + 0.8, includePassableBlocks: false })) { yield 1; continue }
        } else stuck = 0
        pos = addVec(pos, dir, Math.min(DRAGON.speed, reachable ? distance : DRAGON.speed))
        dragon.setProperty("fox:inclinacao", pitchOf(dir))
        if (t <= 24) dragon.setProperty("fox:tamanho", grown)
        dragon.teleport(up(pos, -0.5 * grown), { rotation: { x: 0, y: yawOf(dir) } })
        if (t % 5 === 0) effect(dim, "fox:mo_lascas", addVec(pos, dir, -2), 0.5)
        if (t % 12 === 0) sound(dim, "step.wood", pos, 2, 0.6)
        yield 1
    }
    return false
}

// Enrolado: segura o alvo no lugar e passa o chakra dele para quem usou, até acabar o tempo ou alguém quebrar a cabeça
function* squeeze(player, dragon, target, size) {
    const dim = dragon.dimension, giant = isGiant(target)
    const victim = isRidden(target) ? target.getComponent("minecraft:rideable")?.getRiders?.()[0] : target
    if (grabStopped(player, target, DRAGON.bite) || blockHit(target, DRAGON.bite, player)) return // o domo aguenta o bote
    const caught = { ...target.location }, base = up(caught, giant ? heightOf(target) * 0.28 : 0)
    const headAt = side => up(addVec(base, side, COIL.ahead * size), COIL.above * size)
    // a cabeça fica onde o alvo consegue ver e bater: na frente dele, ou no primeiro lado sem parede
    const angle = Math.atan2(yawVector(target).z, yawVector(target).x)
    const side = [0, 1, -1, 2, -2, 3, -3, 4].map(i => ({ x: Math.cos(angle + i * Math.PI / 4), y: 0, z: Math.sin(angle + i * Math.PI / 4) })).find(option => isFree(dim, up(headAt(option), 0.5)))
        ?? yawVector(target)
    const place = () => dragon.teleport(headAt(side), { rotation: { x: 0, y: yawOf({ x: -side.x, y: 0, z: -side.z }) } })
    dragon.setProperty("fox:tamanho", size)
    dragon.setProperty("fox:inclinacao", 0)
    dragon.setProperty("fox:enrolado", true)
    place()
    hurt(player, target, DRAGON.bite)
    for (let i = 0; i < Math.min(4, Math.ceil(size / 3)); i++) chips(dim, up(base, 1 + i * size * 0.4), 1.2 * Math.min(3, size))
    effect(dim, "fox:mo_fumaca", base, 2 * Math.min(4, size))
    sound(dim, "mob.enderdragon.growl", caught, 1, 1.7)
    sound(dim, "dig.wood", caught, 3, 0.6)
    const drained = isPlayer(victim) ? victim : undefined
    if (drained) rechargeBlocked.add(drained.id)
    try {
        for (let t = 0; t < DRAGON.holdTicks; t++) {
            if (isBroken(dragon) || !canHurt(target, player) || target.dimension.id !== dim.id || player.dimension.id !== dim.id) return
            holdStill(target, caught)
            place()
            if (t % 5 === 0 && drained) {
                const have = Number(drained.getProperty("fox:chakra")), transformed = drained.getProperty("fox:modes") !== "none"
                const wanted = DRAGON.drain / 4 * (transformed ? DRAGON.transformedPercent / 100 : 1)
                // sem chakra nenhum, a próxima cobrança desfaz a forma (chakra.js)
                if (have > 0 || transformed) chakraDownRate(drained, wanted)
                give(player, Math.min(have, wanted))
            }
            if (t % 20 === 10 && !drained) {
                hurt(player, target, DRAGON.mobDamage)
                give(player, DRAGON.mobChakra)
            }
            if (t % 3 === 0) {
                const from = up(base, size), to = addVec(up(player.location, 1.2), from, -1)
                effect(dim, "fox:mo_dreno", from, Math.min(12, Math.hypot(to.x, to.y, to.z)), normalize(to), { red: 0.35, green: 0.8, blue: 1 })
                effect(dim, "fox:mo_dreno", up(player.location, 1), 0.6, { x: 0, y: 1, z: 0 }, { red: 0.35, green: 0.8, blue: 1 })
            }
            if (t % 14 === 0) effect(dim, "fox:mo_lascas", up(base, size), 0.6)
            if (t % 25 === 0) sound(dim, "step.wood", caught, 2, 0.5)
            yield 1
        }
    } finally {
        if (drained) rechargeBlocked.delete(drained.id)
    }
}
const give = (player, chakra) => { if (chakra > 0) player.setProperty("fox:chakra", Math.min(player.getProperty("fox:chakra_max"), player.getProperty("fox:chakra") + chakra)) }

//-----------------KAJUKAI KOURIN: A FLORESTA DE PÓLEN------------------------//
// faintAfter: ticks respirando pólen até desmaiar. height: acima disso o ar está limpo
const FOREST = { radius: 9, ticks: 240, reach: 20, trees: 5, life: 12, height: 6, faintAfter: 120, faintTicks: 50, immuneTicks: 80 }
register({
    item: "mokuton_floresta",
    settings: {
        radius: [FOREST, "radius", { min: 3, max: 24 }], duration_seconds: [FOREST, "ticks", { min: 1, max: 60, x: 20 }], range: [FOREST, "reach", { min: 0, max: 48 }],
        tree_count: [FOREST, "trees", { min: 1, max: 12, integer: true }], tree_health: [FOREST, "life", { min: 1 }], pollen_height_blocks: [FOREST, "height", { min: 1, max: 30 }],
        seconds_in_pollen_to_faint: [FOREST, "faintAfter", { min: 0.5, max: 60, x: 20 }], faint_seconds: [FOREST, "faintTicks", { max: 15, x: 20 }], immunity_after_faint_seconds: [FOREST, "immuneTicks", { max: 60, x: 20 }],
    },
    cost: 70, cooldown: 30, gesture: "chao",
    prepare(player) {
        const dim = player.dimension, aim = aimPoint(player, FOREST.reach)
        const y = groundAt(dim, aim, 3, 24)
        if (y === undefined) return fail("aim_ground")
        const center = { ...aim, y }, turn = Math.random() * Math.PI * 2, spots = []
        for (let i = 0; i < FOREST.trees; i++) {
            const a = turn + i / FOREST.trees * Math.PI * 2, spot = { x: center.x + Math.cos(a) * FOREST.radius * 0.7, y, z: center.z + Math.sin(a) * FOREST.radius * 0.7 }
            const ground = groundAt(dim, spot, 4, 7)
            if (ground !== undefined) spots.push({ ...spot, y: ground })
        }
        return spots.length ? { center, spots } : fail("aim_ground")
    },
    *execute(player, { center, spots }) {
        yield 2
        const dim = player.dimension, ids = []
        let trees = []
        const wilt = tree => {
            forgetWood(tree.id)
            if (!tree.isValid()) return
            chips(dim, up(tree.location, 2), 1.6)
            sound(dim, "mob.zombie.woodbreak", tree.location, 0.8, 0.7)
            tree.setProperty("fox:murcha", true)
            mc.system.runTimeout(() => { if (tree.isValid()) tree.remove() }, 18)
        }
        try {
            shakeCamera(player, 0.5, 1)
            for (const spot of spots) {
                const tree = dim.spawnEntity("fox:arvore_flor", spot)
                tree.setProperty("fox:tamanho", 1.5 + Math.random() * 0.5)
                tree.setRotation({ x: 0, y: Math.random() * 360 })
                trackWood(tree, player, FOREST.life, () => {
                    if (!tree.isValid()) return
                    chips(dim, up(tree.location, 1.5), 0.8)
                    effect(dim, "fox:mo_petalas", up(tree.location, 3), 1)
                    sound(dim, "dig.wood", tree.location, 2, 0.8)
                })
                ids.push(tree.id)
                trees.push(tree)
                effect(dim, "fox:te_pedras", spot, 1.2)
                effect(dim, "fox:mo_fumaca", spot, 2.6)
                sound(dim, "dig.wood", spot, 2, 0.5)
                yield 3
            }
            yield 20
            const breath = new Map(), immune = new Map() // id do alvo -> ticks de pólen, e tick em que pode desmaiar de novo
            for (let t = 0; t < FOREST.ticks && trees.length; t++) {
                if (player.dimension.id !== dim.id) break
                trees = trees.filter(tree => !isBroken(tree) || wilt(tree))
                pollen(dim, center, trees, t)
                if (t % 5 === 0) breathe(player, dim, center, breath, immune)
                yield 1
            }
        } finally {
            trees.forEach(wilt)
            ids.forEach(forgetWood)
        }
    },
})

function pollen(dim, center, trees, t) {
    if (t % 6 === 0) effect(dim, "fox:mo_polen", up(center, 0.3), FOREST.radius)
    if (t % 8 === 0) effect(dim, "fox:mo_nevoa", center, FOREST.radius * 0.85)
    if (!trees.length) return
    const tree = trees[Math.floor(t / 4) % trees.length]
    if (t % 4 === 0 && tree.isValid()) {
        effect(dim, "fox:mo_polen", up(tree.location, 2.4), 1.6)
        if (t % 8 === 0) effect(dim, "fox:mo_nevoa", up(tree.location, 2.4), 1.2) // a nuvem amarela sai de dentro da flor
        else if (t % 12 === 0) effect(dim, "fox:mo_petalas", up(tree.location, 3), 1)
    }
    if (t % 30 === 0) sound(dim, "block.cherry_leaves.break", center, 2, 0.7)
}

// A cada 5 ticks. Quem saiu do pólen se recupera três vezes mais depressa do que piorou
function breathe(player, dim, center, breath, immune) {
    const inside = new Set(), now = mc.system.currentTick
    for (const target of dim.getEntities({ location: center, maxDistance: FOREST.radius + FOREST.height })) {
        if (!canHurt(target, player) || target.typeId === "fox:arvore_flor" || target.typeId === "fox:dragao_madeira") continue
        const { x, z } = target.location, y = isRidden(target) ? center.y : target.location.y
        if (Math.hypot(x - center.x, z - center.z) > FOREST.radius || y < center.y - 4 || y > center.y + FOREST.height) continue
        const victim = isRidden(target) ? target.getComponent("minecraft:rideable")?.getRiders?.()[0] : target
        if (!victim || victim.id === player.id || inside.has(victim.id) || now < (immune.get(victim.id) ?? 0)) continue
        if (isAbsorbed(victim)) return // Caminho Preta
        if (!overpower(player, target)) continue // os fortes também desmaiam, por mais chakra
        inside.add(victim.id)
        const level = (breath.get(victim.id) ?? 0) + 5, part = level / FOREST.faintAfter
        breath.set(victim.id, level)
        if (part >= 1) {
            breath.delete(victim.id)
            immune.set(victim.id, now + FOREST.faintTicks + FOREST.immuneTicks)
            faint(victim)
            continue
        }
        // a cegueira precisa durar mais do que o intervalo, senão pisca
        try { if (part > 0.45) victim.addEffect("blindness", 40, { showParticles: false }) } catch { }
        effect(dim, "fox:mo_polen", up(victim.location, 0.8), 0.6)
        if (isPlayer(victim)) victim.onScreenDisplay.setActionBar(msg("§e", text("wood.pollen", `${Math.min(99, Math.round(part * 100))}%`)))
    }
    for (const [id, level] of breath) if (!inside.has(id)) level > 15 ? breath.set(id, level - 15) : breath.delete(id)
}

function faint(victim) {
    const ticks = FOREST.faintTicks
    if (ticks <= 0) return
    stun(victim, ticks)
    try {
        victim.addEffect("blindness", ticks + 20, { showParticles: false })
        victim.addEffect("weakness", ticks, { amplifier: 20, showParticles: false })
        paralyze(victim, ticks)
        effect(victim.dimension, "fox:mo_petalas", up(victim.location, 1.6), 1)
        if (!isPlayer(victim)) return
        victim.onScreenDisplay.setActionBar(msg("§e", text("wood.fainted")))
        victim.camera.fade({ fadeColor: { red: 0, green: 0, blue: 0 }, fadeTime: { fadeInTime: 0.4, holdTime: Math.max(0, ticks / 20 - 0.9), fadeOutTime: 0.8 } })
    } catch { } // pode ter morrido neste instante
}

//-----------------SASHIKI: A ESTACA QUE BROTA------------------------//
const STAKE = { hit: 3, burst: 10, radius: 4, reach: 45, speed: 2, ticks: 200 }
const stakes = new Map() // id do jogador -> { stuck, detonate, lastUse }
register({
    item: "mokuton_estaca",
    settings: {
        stake_damage: [STAKE, "hit"], explosion_damage: [STAKE, "burst"], explosion_radius: [STAKE, "radius", { min: 1, max: 20 }], range: [STAKE, "reach", { min: 2, max: 100 }],
        speed: [STAKE, "speed", { min: 0.1, max: 5 }], stuck_duration_seconds: [STAKE, "ticks", { min: 1, max: 60, x: 20 }],
    },
    cost: 35, cooldown: 12, ownCooldown: true, gesture: "estender",
    // com uma estaca no mundo, usar o jutsu faz os galhos explodirem. O botão segurado repete o uso: só o aperto novo conta
    takeOver(player) {
        const stake = stakes.get(player.id)
        if (!stake || isHidden(player)) return false
        const repeated = mc.system.currentTick - stake.lastUse < 8
        stake.lastUse = mc.system.currentTick
        if (!repeated && stake.stuck) stake.detonate = true
        return true
    },
    *execute(player) {
        const state = { stuck: false, detonate: false, lastUse: mc.system.currentTick }, { id } = player, dim = player.dimension
        stakes.set(id, state)
        let stake
        try {
            yield 2
            const pos = addVec(player.getHeadLocation(), player.getViewDirection(), 0.8), dir = normalize(addVec(aimPoint(player, STAKE.reach), pos, -1))
            stake = dim.spawnEntity("fox:estaca", pos)
            const point = (where, options) => stake.isValid() && stake.teleport(where, options)
            stake.setProperty("fox:inclinacao", pitchOf(dir))
            point(pos, { rotation: { x: 0, y: yawOf(dir) } })
            sound(dim, "item.trident.throw", pos, 2, 0.7)
            sound(dim, "dig.wood", pos, 1.5, 1.2)
            let end = pos
            /** @type {mc.Entity | undefined} */
            let host
            const back = yield* projectileJutsu(player, { // back: a estaca voltou com a Gunbai
                dim, pos, dir, speed: STAKE.speed, reach: STAKE.reach, radius: 0.7,
                onTurn: () => { if (stake.isValid()) stake.setProperty("fox:inclinacao", pitchOf(dir)) },
                onFly(p, t) {
                    end = p
                    point(p, { rotation: { x: 0, y: yawOf(dir) } })
                    if (t % 3 === 0) effect(dim, "fox:mo_lascas", p, 0.15)
                },
                onHit(p, target) {
                    end = p
                    host = target
                    // encosta a ponta no bloco, em vez de parar no meio do caminho
                    const wall = !target && dim.getBlockFromRay(p, dir, { maxDistance: STAKE.speed + 1, includePassableBlocks: false })
                    if (wall) end = addVec(p, dir, Math.max(0, distanceBetween(p, addVec(wall.block.location, { x: 0.5, y: 0.5, z: 0.5 })) - 1.3))
                },
            })
            const offset = host ? addVec(up(host.location, (host.getHeadLocation().y - host.location.y) * 0.7), dir, -0.5) : end
            const relative = host && addVec(offset, host.location, -1)
            end = offset
            point(end, { rotation: { x: 0, y: yawOf(dir) } })
            stake.setProperty("fox:cravada", true)
            state.stuck = true
            chips(dim, addVec(end, dir, 0.6), 0.7)
            sound(dim, "item.trident.hit_ground", end, 2, 0.6)
            if (host) asReturned(back, () => hurt(player, host, STAKE.hit))
            for (let t = 0; t < STAKE.ticks && !state.detonate; t++) {
                if (!stake.isValid() || player.dimension.id !== dim.id) return
                if (host) { // vai junto com quem foi acertado; se ele morrer, fica onde estava
                    if (host.isValid() && host.dimension.id === dim.id) point(end = addVec(host.location, relative))
                    else host = undefined
                }
                if (t % 20 === 0) player.onScreenDisplay.setActionBar(msg("§2", text("wood.stake_ready", Math.ceil((STAKE.ticks - t) / 20))))
                yield 1
            }
            if (state.detonate) asReturned(back, () => burstBranches(player, dim, end))
            else chips(dim, end, 0.6)
        } finally {
            if (stakes.get(id) === state) stakes.delete(id)
            if (stake?.isValid()) stake.remove()
        }
    },
})

function burstBranches(player, dim, pos) {
    const branches = dim.spawnEntity("fox:galhos", pos)
    branches.setProperty("fox:tamanho", STAKE.radius / 1.7) // os galhos do modelo têm cerca de 1,7 bloco
    branches.setRotation({ x: 0, y: Math.random() * 360 })
    chips(dim, pos, 2.2)
    effect(dim, "fox:mo_fumaca", pos, 1.6)
    effect(dim, "fox:fx_onda", pos, STAKE.radius / 9, undefined, { red: 0.75, green: 0.6, blue: 0.3 })
    sound(dim, "mob.zombie.woodbreak", pos, 1.6, 0.6)
    sound(dim, "random.explode", pos, 1.2, 1.5)
    shakeCamera(player, 0.6, 0.3)
    for (const target of targetsIn(player, dim, pos, STAKE.radius)) {
        hurt(player, target, STAKE.burst)
        effect(dim, "fox:mo_sangue", up(target.location, 1), 1)
        shove(target, normalize({ ...addVec(target.location, pos, -1), y: 0 }), 1.6, 0.45)
    }
}

//-----------------HOUBI: O DOMO COM CARA DE DRAGÃO------------------------//
// hitChakra: por golpe recebido; damageChakra: por ponto de dano que ele teria tirado
const DOME = { perSecond: 10, hitChakra: 8, damageChakra: 4, push: 2.6 }
register({
    item: "mokuton_domo",
    settings: { chakra_per_second: [DOME, "perSecond"], chakra_per_blocked_hit: [DOME, "hitChakra"], chakra_per_blocked_damage: [DOME, "damageChakra"], push_radius: [DOME, "push", { max: 10 }] },
    cost: 30, cooldown: 14, holdable: true, gesture: "chao",
    prepare: player => inSusanoo(player) ? fail("dome_susanoo") : {},
    *execute(player, context, charge) {
        const dim = player.dimension, spot = { ...player.location }, { id } = player
        const dome = dim.spawnEntity("fox:domo_houbi", spot)
        const face = () => ({ rotation: { x: 0, y: player.getRotation().y } })
        dome.teleport(spot, face())
        let bill = 0, lastHit = -100 // chakra dos golpes deste tick
        raiseShield(player, damage => {
            bill += DOME.hitChakra + damage * DOME.damageChakra
            if (mc.system.currentTick - lastHit < 4 || !dome.isValid()) return
            lastHit = mc.system.currentTick
            try { dome.playAnimation("animation.domo_houbi.golpe") } catch { }
            const hitAt = up(addVec(spot, frontOf(player), 1.7), 1.2)
            chips(dim, hitAt, 1 + Math.min(1.5, damage / 20))
            sound(dim, "dig.wood", spot, 3, 0.5)
            sound(dim, "mob.zombie.wood", spot, 1.2, 0.7)
        })
        rechargeBlocked.add(id) // agachado o chakra volta depressa demais: o domo não acabaria nunca
        try {
            effect(dim, "fox:te_pedras", spot, 2)
            effect(dim, "fox:mo_fumaca", spot, 3)
            chips(dim, up(spot, 0.5), 1.8)
            sound(dim, "dig.wood", spot, 3, 0.4)
            sound(dim, "mob.enderdragon.growl", spot, 0.8, 1.5)
            shakeCamera(player, 0.4, 0.4)
            for (const near of targetsIn(player, dim, up(spot, 1), DOME.push)) shove(near, normalize({ ...addVec(near.location, spot, -1), y: 0 }), 1.4, 0.35)
            for (let t = 0; charge.holding() || t < 14; t++) { // um toque também ergue o domo por um instante
                if (player.dimension.id !== dim.id || !dome.isValid()) break
                const cost = bill + DOME.perSecond / 20
                bill = 0
                const left = player.getProperty("fox:chakra") - cost
                chakraDownRate(player, cost)
                if (left <= 0) {
                    player.onScreenDisplay.setActionBar(msg("§c", text("wood.dome_broke")))
                    break
                }
                lockMovement(player, 3)
                if (distanceBetween(player.location, spot) > 0.25) player.teleport(spot, { keepVelocity: false })
                dome.teleport(spot, face())
                yield 1
            }
        } finally {
            rechargeBlocked.delete(id)
            lowerShield(player)
            if (dome.isValid()) {
                chips(dim, up(spot, 1.5), 2)
                sound(dim, "mob.zombie.woodbreak", spot, 0.8, 0.8)
                dome.setProperty("fox:aberto", true)
                mc.system.runTimeout(() => { if (dome.isValid()) dome.remove() }, 11)
            }
        }
    },
})
