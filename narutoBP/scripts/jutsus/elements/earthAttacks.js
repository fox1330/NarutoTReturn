import * as mc from "@minecraft/server"
import { addVec, aimedTarget, aimPoint, canHurt, distanceBetween, effect, force, frontOf, groundAt, hurt, grabStopped, isAbsorbed, normalize, overpower, priceAgainst, projectileJutsu, register, shakeCamera, sound, spendMore, targetsIn, up, yawOf } from "./base.js"
import { breakGround, dust, newPatch, spawnEarth } from "./earthShapes.js"
import { STRIKE, between, crumble, phase } from "./sandWave.js"
import { canDestroy } from "../destruction.js"
import { DOMU, harden, isHardened } from "../../ninja/domu.js"
import { isHidden } from "../../ninja/intangible.js"
import { inSusanoo } from "../../ninja/perfectSusanoo.js"
import { blockHit } from "../../ninja/shield.js"
import { asReturned, currentReturn } from "../../ninja/gunbai.js"
import { heightOf, holdStill, widthOf } from "../../ninja/strength.js"
import { fail } from "../../ninja/text.js"

// Os jutsus de terra que vão até o inimigo, e o Domu. Os que ficam no lugar estão em earth.js.
const pitchOf = dir => Math.max(-90, Math.min(90, Math.asin(Math.max(-1, Math.min(1, dir.y))) * 180 / Math.PI))
const flat = (a, b) => normalize({ x: b.x - a.x, y: 0, z: b.z - a.z })

//-----------------DORYUUDAN: O DRAGÃO DE TERRA------------------------//
// O jogo ignora golpes muito seguidos no mesmo alvo: os acertos somam e saem a cada 10 ticks
function hitPool(player) {
    const hits = new Map()
    return {
        add(target, damage) {
            const hit = hits.get(target.id) ?? { target, damage: 0, free: 0, back: currentReturn() } // back: a bala voltou com a Gunbai
            hit.damage += damage
            hits.set(target.id, hit)
        },
        flush(t, all = false) {
            for (const [id, hit] of hits) {
                if (!hit.damage || (!all && t < hit.free)) continue
                if (!asReturned(hit.back, () => canHurt(hit.target, player))) { hits.delete(id); continue }
                asReturned(hit.back, () => hurt(player, hit.target, hit.damage))
                hit.damage = 0
                hit.free = t + 10
            }
        },
        get pending() { return [...hits.values()].some(hit => hit.damage) },
    }
}

const DRAGON = { damage: 2.2, tap: 5, held: 18, every: 4, reach: 45, speed: 1.35, radius: 0.9 }
const DRAGON_SIZE = 0.95
register({
    item: "jutsu_doryudan",
    settings: { damage_per_bullet: [DRAGON, "damage"], bullets_on_tap: [DRAGON, "tap", { min: 1, max: 60, integer: true }], bullets_when_held: [DRAGON, "held", { min: 1, max: 200, integer: true }],
        range: [DRAGON, "reach", { min: 4, max: 100 }], speed: [DRAGON, "speed", { min: 0.2, max: 4 }] },
    cost: 50, cooldown: 12, holdable: true, gesture: "chao",
    prepare: player => groundAt(player.dimension, player.location, 1.5, 4) === undefined ? fail("aim_ground") : {},
    *execute(player, context, charge) {
        const dim = player.dimension, front = frontOf(player), side = { x: -front.z, y: 0, z: front.x }
        // sai do chão ao lado de quem usa, para não tapar a mira
        const beside = addVec(addVec(player.location, side, 2.1), front, 0.9), base = { ...beside, y: groundAt(dim, beside, 2.5, 4) ?? player.location.y }
        const dragon = spawnEarth(dim, "dragao", base, DRAGON_SIZE, yawOf(front)), pool = hitPool(player)
        /** @type {{ ball: mc.Entity, flight: Generator }[]} */
        const bullets = []
        let shots = 0, spitting = false, stopped = false
        try {
            breakGround(dim, base, 1.7)
            dust(dim, up(base, 0.1), 1.6, [["jorro", 1.8], ["onda", 1.6]])
            sound(dim, "mob.irongolem.crack", base, 2, 0.5)
            sound(dim, "mob.ravager.roar", base, 1.4, 0.7)
            shakeCamera(player, 0.4, 0.5)
            let aim = player.getViewDirection()
            for (let t = 0; t < 1200; t++) {
                aim = player.getViewDirection()
                if (dragon.isValid()) {
                    dragon.teleport(base, { rotation: { x: 0, y: yawOf(aim) } })
                    dragon.setProperty("fox:mira", pitchOf(aim))
                }
                // um toque solta poucas; segurando, ele continua até o limite
                if (!stopped && t >= 13 && (t - 13) % DRAGON.every === 0) {
                    const holding = charge.holding() && distanceBetween(player.location, base) < 14
                    if (shots < DRAGON.tap || (holding && shots < DRAGON.held)) {
                        shots++
                        if (!spitting) phase(dragon, STRIKE)
                        spitting = true
                        spit(aim)
                    } else {
                        stopped = true
                        phase(dragon, 0)
                    }
                }
                for (let i = bullets.length - 1; i >= 0; i--) if (bullets[i].flight.next().done) bullets.splice(i, 1)
                pool.flush(t)
                if (stopped && !bullets.length && !pool.pending) return
                yield 1
            }
        } finally {
            pool.flush(0, true)
            for (const { ball } of bullets) if (ball.isValid()) ball.remove()
            dust(dim, up(base, 0.2), 1.6, [["poeira", 1.2], ["torroes", 0.8]])
            sound(dim, "dig.gravel", base, 2, 0.5)
            crumble([dragon], 15)
        }

        function spit(aim) {
            const forward = normalize({ x: aim.x, y: 0, z: aim.z || 0.001 }), mouth = addVec(up(base, 2.7 * DRAGON_SIZE + aim.y * 1.3), forward, 2 * DRAGON_SIZE)
            const target = aimPoint(player, DRAGON.reach), dir = normalize(addVec(target, mouth, -1)), spread = 0.018
            for (const axis of ["x", "y", "z"]) dir[axis] += between(-spread, spread)
            const ball = spawnEarth(dim, "bala", mouth, between(0.95, 1.25), yawOf(dir))
            ball.setProperty("fox:mira", pitchOf(dir))
            dust(dim, mouth, 0.7, [["nuvem", 1], ["graos", 0.7]])
            sound(dim, "mob.ghast.fireball", mouth, 0.8, 0.55)
            sound(dim, "dig.gravel", mouth, 1.6, between(0.6, 0.8))
            bullets.push({ ball, flight: projectileJutsu(player, {
                dim, pos: mouth, dir, speed: DRAGON.speed, reach: DRAGON.reach, radius: DRAGON.radius,
                onFly(pos, t) {
                    if (ball.isValid()) ball.teleport(pos, { rotation: { x: 0, y: yawOf(dir) } })
                    if (t % 2 === 0) dust(dim, pos, 0.8, [["rastro_nuvem", 1]])
                    dust(dim, pos, 0.7, [["rastro", 0.8]])
                },
                onTurn: () => ball.isValid() && ball.setProperty("fox:mira", pitchOf(dir)),
                onHit(pos, struck) {
                    if (ball.isValid()) ball.remove()
                    dust(dim, pos, 1, [["torroes", 1.1], ["nuvem", 1.1], ["graos", 0.9]])
                    sound(dim, "dig.stone", pos, 1.6, between(0.5, 0.7))
                    if (!struck) return
                    pool.add(struck, DRAGON.damage)
                    force(player, struck, dir, 0.25, 0.12)
                },
            }) })
        }
    },
})

//-----------------DORYOU DANGO: A BOLA DE TERRA------------------------//
const DUMPLING = { damage: 13, radius: 2.2, reach: 34, speed: 0.95 }
register({
    item: "jutsu_doryodango",
    settings: { damage: [DUMPLING, "damage"], radius: [DUMPLING, "radius", { min: 0.5, max: 10 }], range: [DUMPLING, "reach", { min: 4, max: 120 }], speed: [DUMPLING, "speed", { min: 0.2, max: 3 }] },
    cost: 60, cooldown: 14, gesture: "chao",
    *execute(player) {
        const dim = player.dimension, { radius } = DUMPLING, front = frontOf(player)
        const spot = addVec(player.location, front, radius + 1.6), ground = groundAt(dim, spot, 3, 6) ?? player.location.y
        // ela nasce enterrada, mas nunca abaixo do fundo do mundo: no mundo plano só há 4 blocos de chão
        const bottom = dim.heightRange.min, inWorld = pos => ({ ...pos, y: Math.max(bottom, pos.y) })
        const ball = spawnEarth(dim, "esfera", inWorld({ ...spot, y: ground - radius * 1.9 }), radius, yawOf(front)), struck = new Set()
        // center: o meio da bola; o modelo tem o chão dela na origem
        let center = { ...spot, y: ground - radius * 0.9 }
        const place = dir => { if (ball.isValid()) ball.teleport(inWorld(up(center, -radius)), { rotation: { x: 0, y: yawOf(dir) } }) }
        try {
            // o chão racha, e a bola é arrancada dele até ficar acima de quem usa
            const base = { ...spot, y: ground }, rise = 16
            breakGround(dim, base, radius * 1.1)
            sound(dim, "mob.warden.dig", base, 3, 0.6)
            shakeCamera(player, 0.4, 0.9)
            for (let t = 1; t <= rise; t++) {
                const f = t / rise
                center = { ...spot, y: ground - radius * 0.9 + (radius * 1.9 + 1.3) * f * f * (3 - 2 * f) }
                place(front)
                if (t % 3 === 0) dust(dim, up(base, 0.2), radius, [["torroes", 0.6], ["nuvem", 0.6], ["sobe", 0.8]])
                if (t % 5 === 0) sound(dim, "mob.irongolem.crack", base, 2, 0.5 + f * 0.3)
                yield 1
            }
            player.playAnimation("animation.jutsu.estender", { blendOutTime: 0.2 })
            sound(dim, "mob.ravager.roar", center, 1, 0.6)
            yield 3

            const aim = addVec(aimPoint(player, DUMPLING.reach), center, -1), dir = flat(center, addVec(center, aim))
            if (ball.isValid()) ball.setProperty("fox:giro", Math.min(2000, DUMPLING.speed * 20 / radius * 57.3))
            phase(ball, STRIKE)
            let fallSpeed = -0.28 - Math.max(0, Math.min(0.5, normalize(aim).y)), rolling = false
            for (let far = 0; far < DUMPLING.reach; far += DUMPLING.speed) {
                // parede mais alta que um terço da bola: ela se parte ali
                const wall = dim.getBlockFromRay(up(center, -radius * 0.35), dir, { maxDistance: radius + DUMPLING.speed, includePassableBlocks: false })
                if (wall) break
                center = addVec(center, dir, DUMPLING.speed)
                fallSpeed = Math.min(1.6, fallSpeed + 0.11)
                const floor = groundAt(dim, center, radius * 0.6, radius + 12)
                if (floor !== undefined && center.y - fallSpeed - radius <= floor) {
                    if (!rolling || fallSpeed > 0.7) {
                        breakGround(dim, { ...center, y: floor }, radius)
                        sound(dim, "random.explode", center, 1.4, 0.6)
                        shakeCamera(player, 0.7, 0.3)
                    }
                    rolling = true
                    center.y += Math.max(-1, Math.min(0.8, floor + radius - center.y))
                    fallSpeed = 0
                } else center.y -= fallSpeed
                if (center.y < bottom + 1) break // caiu no vazio
                place(dir)
                const under = up(center, -radius + 0.1)
                if (rolling) {
                    dust(dim, under, radius, [["rastro_nuvem", 0.9], ["rastro", 1]])
                    if (Math.round(far / DUMPLING.speed) % 3 === 0) dust(dim, under, radius, [["rachadura", 0.8], ["torroes", 0.5], ["poeira", 0.7]])
                    sound(dim, "dig.gravel", center, 2, 0.5)
                }
                for (const target of targetsIn(player, dim, center, radius + 0.5)) {
                    if (struck.has(target.id)) continue
                    struck.add(target.id)
                    hurt(player, target, DUMPLING.damage)
                    force(player, target, dir, 1.3, 0.55)
                    dust(dim, up(target.location, 0.8), 1.2, [["nuvem", 1], ["torroes", 1]])
                    sound(dim, "random.anvil_land", target.location, 1, 0.5)
                }
                yield 1
            }
            sound(dim, "random.explode", center, 2, 0.55)
            sound(dim, "mob.irongolem.crack", center, 3, 0.5)
            shakeCamera(player, 0.9, 0.4)
        } finally {
            if (ball.isValid()) ball.remove()
            dust(dim, center, radius, [["torroes", 1.7], ["nuvem", 1.3], ["graos", 1.3]])
            dust(dim, up(center, -radius + 0.1), radius, [["onda", 1.5], ["jorro", 1.4], ["poeira", 1.2]])
        }
    },
})

//-----------------SHINJUU ZANSHU: SÓ A CABEÇA DE FORA------------------------//
const BURIAL = { damage: 7, ticks: 80, reach: 18, speed: 0.95 }
const SLAB = "minecraft:mud_brick_slab", AIR = "minecraft:air"
// Buraco de um bloco e meio (ou meio, para os baixos) onde o alvo cabe em pé. undefined quando não dá para abrir ali
function digHole(player, dim, spot, height) {
    if (!canDestroy(dim)) return
    const deep = height >= 1.6 ? 2 : 1, x = Math.floor(spot.x), y = Math.round(spot.y), z = Math.floor(spot.z), blocks = []
    try {
        for (let i = 1; i <= deep; i++) {
            const block = dim.getBlock({ x, y: y - i, z })
            // baús e outros blocos com itens dentro ficam como estão, e o que não se quebra também
            if (!block || block.isAir || block.isLiquid || block.getComponent("minecraft:inventory") || /bedrock|barrier|portal|command|door|bed$|sign|shulker|structure|agua_firme/.test(block.typeId)) return
            blocks.push(block)
        }
        const patch = newPatch(dim, player)
        blocks.forEach((block, i) => patch.put(block, i === deep - 1 ? SLAB : AIR))
        return { patch, spot: { x: x + 0.5, y: y - deep + 0.5, z: z + 0.5 } }
    } catch { }
}
register({
    item: "jutsu_zanshu",
    settings: { damage: [BURIAL, "damage"], hold_duration_seconds: [BURIAL, "ticks", { min: 0.5, max: 30, x: 20 }], range: [BURIAL, "reach", { min: 2, max: 64 }] },
    cost: 40, cooldown: 14, gesture: "chao",
    prepare(player) {
        const target = aimedTarget(player, BURIAL.reach, 3)
        if (!target) return fail("aim_target", BURIAL.reach)
        const { extra, error } = priceAgainst(player, this.cost, target)
        return error ? { error } : { target, extra }
    },
    *execute(player, { target, extra }) {
        if (extra) spendMore(player, extra)
        const dim = player.dimension
        let pos = { ...player.location }, hole, collar, mound
        const release = () => {
            hole?.patch.undo()
            if (hole && target.isValid() && target.location.y < hole.spot.y + 1.2) target.teleport({ ...hole.spot, y: top.y + 0.05 }, { keepVelocity: false })
            hole = undefined
        }
        let top = pos
        try {
            // alguma coisa corre por baixo da terra até os pés do alvo
            sound(dim, "mob.warden.dig", pos, 2, 1.1)
            breakGround(dim, pos, 0.8)
            for (let t = 0; t < 60; t++) {
                if (!target.isValid() || target.dimension.id !== dim.id || isHidden(target)) return
                const left = Math.hypot(target.location.x - pos.x, target.location.z - pos.z)
                if (left < BURIAL.speed) break
                const dir = flat(pos, target.location), next = addVec(pos, dir, BURIAL.speed)
                pos = { ...next, y: groundAt(dim, next, 3, 8) ?? next.y }
                mound ??= spawnEarth(dim, "monte", pos, 0.8, yawOf(dir))
                if (mound.isValid()) mound.teleport(pos, { rotation: { x: 0, y: yawOf(dir) } })
                dust(dim, up(pos, 0.1), 0.9, [["rastro_nuvem", 0.9], ["torroes", 0.5]])
                if (t % 2 === 0) dust(dim, up(pos, 0.05), 0.8, [["rachadura", 1]])
                if (t % 2 === 0) sound(dim, "dig.gravel", pos, 1.6, 0.6)
                yield 1
            }
            if (!target.isValid() || grabStopped(player, target, BURIAL.damage)) return
            top = { ...target.location, y: groundAt(dim, target.location, 1.5, 4) ?? target.location.y }
            const height = heightOf(target), size = Math.max(0.75, widthOf(target) / 0.95)
            if (blockHit(target, 0, player)) return breakGround(dim, top, 1.4)
            if (height <= 2.6 && widthOf(target) <= 1) hole = digHole(player, dim, top, height)
            const spot = hole?.spot ?? top
            if (hole) top = { ...hole.spot, y: top.y }
            collar = spawnEarth(dim, "cova", top, size, Math.random() * 360)
            holdStill(target, spot)
            breakGround(dim, top, size * 1.5)
            dust(dim, up(top, 0.1), size, [["jorro", 1.7], ["onda", 1.8]])
            sound(dim, "mob.irongolem.crack", top, 2.5, 0.55)
            sound(dim, "dig.gravel", top, 3, 0.5)
            shakeCamera(player, 0.5, 0.35)
            hurt(player, target, BURIAL.damage)
            for (let t = 0; t < BURIAL.ticks; t++) {
                if (!target.isValid() || target.dimension.id !== dim.id || isHidden(target)) return
                holdStill(target, spot)
                if (t % 15 === 7) dust(dim, up(top, 0.15), size, [["graos", 0.5], ["poeira", 0.8]])
                if (t % 20 === 0) sound(dim, "dig.gravel", top, 1, 0.7)
                yield 1
            }
        } finally {
            release()
            if (mound?.isValid()) crumble([mound], 5)
            if (collar) {
                dust(dim, up(top, 0.15), 1.2, [["torroes", 0.9], ["nuvem", 1]])
                crumble([collar], 9)
            }
        }
    },
})

//-----------------DOMU: A PELE DURA------------------------//
register({
    item: "jutsu_domu",
    settings: { duration_seconds: [DOMU, "ticks", { min: 1, max: 600, x: 20 }], resistance_level: [DOMU, "resistance", { min: 0, max: 4, integer: true }], taijutsu_bonus_percent: [DOMU, "taijutsu", { max: 1000 }] },
    cost: 45, cooldown: 30, gesture: "invocar",
    prepare: player => inSusanoo(player) ? fail("dome_susanoo") : isHardened(player) ? fail("domu_active") : {},
    *execute(player) {
        const dim = player.dimension
        sound(dim, "mob.warden.dig", player.location, 1.5, 1.3)
        for (let t = 0; t < 8; t++) { // a terra sobe pelo corpo
            if (t % 2 === 0) dust(dim, up(player.location, 0.1), 0.8, [["sobe", 1], ["suga", 1.2]])
            if (t % 4 === 0) dust(dim, up(player.location, 0.9), 0.8, [["suga_nuvem", 1.3]])
            yield 1
        }
        dust(dim, up(player.location, 1), 1, [["torroes", 0.7], ["graos", 0.7]])
        sound(dim, "random.anvil_land", player.location, 0.7, 0.7)
        sound(dim, "mob.irongolem.repair", player.location, 1.2, 0.6)
        harden(player, broken => {
            dust(player.dimension, up(player.location, 1), 1, [["torroes", broken ? 1.4 : 0.7], ["nuvem", 0.9]])
            sound(player.dimension, "mob.irongolem.crack", player.location, 2, broken ? 0.6 : 0.9)
        })
    },
})

//-----------------SANDO NO JUTSU: AS DUAS MONTANHAS------------------------//
const SANDWICH = { damage: 28, radius: 4, reach: 32, size: 2.2, held: 26 }
register({
    item: "jutsu_sando",
    settings: { damage: [SANDWICH, "damage"], radius: [SANDWICH, "radius", { min: 1, max: 15 }], range: [SANDWICH, "reach", { min: 4, max: 100 }], size: [SANDWICH, "size", { min: 0.5, max: 12 }],
        crushed_duration_seconds: [SANDWICH, "held", { min: 0, max: 20, x: 20 }] },
    cost: 110, cooldown: 30, gesture: "invocar",
    prepare(player) {
        const target = aimedTarget(player, SANDWICH.reach, 4), aim = target?.location ?? aimPoint(player, SANDWICH.reach), y = groundAt(player.dimension, aim, 2, 14)
        return y === undefined ? fail("aim_ground") : { center: { ...aim, y }, target }
    },
    *execute(player, { center, target }) {
        const dim = player.dimension, front = flat(player.location, center), side = { x: -front.z, y: 0, z: front.x }, yaw = yawOf(front)
        const size = Math.min(30, Math.max(SANDWICH.size, target ? heightOf(target) / 3.4 : 0)), gap = 2.75 * size, radius = Math.max(SANDWICH.radius, size * 1.4)
        /** @type {{ target: mc.Entity, across: number, spot: mc.Vector3 }[]} */
        const caught = []
        const both = (distance, act) => { for (const s of [-1, 1]) act(addVec(center, side, s * distance), s) }
        // across: quanto cada um está longe do meio, que é onde as montanhas se encontram
        const hold = (closing = 0) => { for (const it of caught) if (it.target.isValid() && it.target.dimension.id === dim.id && !isHidden(it.target)) holdStill(it.target, addVec(it.spot, side, -it.across * closing)) }
        const mountains = spawnEarth(dim, "sando", center, size, yaw)
        try {
            sound(dim, "mob.warden.dig", center, 4, 0.5)
            sound(dim, "mob.irongolem.crack", center, 4, 0.4)
            shakeCamera(player, 0.7, 1)
            both(gap, p => { breakGround(dim, p, size * 1.5); dust(dim, up(p, 0.2), size, [["jorro", 3], ["onda", 2]]) })
            for (const it of targetsIn(player, dim, up(center, 1), radius)) if (!isAbsorbed(it) && overpower(player, it)) {
                const away = addVec(it.location, center, -1)
                caught.push({ target: it, across: away.x * side.x + away.z * side.z, spot: { ...it.location } })
            }
            for (let t = 0; t < 21; t++) {
                hold()
                if (t % 3 === 0) both(gap + between(-1, 1) * size, p => dust(dim, up(addVec(p, front, between(-1.2, 1.2) * size), 0.2), size, [["torroes", 1], ["nuvem", 1]]))
                if (t % 4 === 0) sound(dim, "dig.stone", center, 3, 0.4 + t * 0.01)
                yield 1
            }
            phase(mountains, STRIKE)
            sound(dim, "mob.ravager.roar", center, 2, 0.5)
            for (let t = 1; t <= 4; t++) {
                hold(t / 4)
                both(gap * (1 - t / 4), p => dust(dim, up(p, 0.2), size, [["rastro_nuvem", 1.6], ["rastro", 1.4]]))
                yield 1
            }
            // o choque
            for (const it of targetsIn(player, dim, up(center, 1), radius)) hurt(player, it, SANDWICH.damage)
            for (let i = -1; i <= 1; i++) dust(dim, up(addVec(center, front, i * size * 1.1), size * 1.6), size, [["torroes", 1.5], ["nuvem", 1.4]])
            dust(dim, up(center, 0.15), size, [["rachadura", 3.2], ["anel", 4.5], ["onda", 3.4], ["poeira", 2.2]])
            dust(dim, up(center, size * 4), size, [["jorro", 1.6], ["nuvem", 1.3]])
            sound(dim, "random.explode", center, 4, 0.5)
            sound(dim, "random.anvil_land", center, 2, 0.4)
            shakeCamera(player, 1.6, 0.6)
            for (let t = 0; t < SANDWICH.held; t++) {
                hold(1)
                if (t % 8 === 4) both(size * 1.5, p => dust(dim, up(p, 0.2), size, [["poeira", 1]]))
                yield 1
            }
        } finally {
            sound(dim, "mob.irongolem.crack", center, 3, 0.5)
            dust(dim, up(center, 0.3), size, [["poeira", 2], ["torroes", 1.5]])
            crumble([mountains], 20)
        }
    },
})
