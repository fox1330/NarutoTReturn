import * as mc from "@minecraft/server"
import { blockRecharge, freeRecharge, rechargeWait } from "../chakra.js"
import { addVec, aimPoint, canHurt, distanceBetween, effect, endedAbsorbed, frontOf, groundAt, hurt, hurtShare, isAbsorbed, normalize, projectileJutsu, register, shakeCamera, shove, sound, spendMore, targetsIn, up, yawOf } from "./elements/base.js"
import { devastate, throwDebris } from "./destruction.js"
import { canGrab } from "./kcCloak.js"
import { putOutBlackFire } from "./mangekyou.js"
import { waveFront } from "./rinnegan.js"
import { lockMovement } from "../ninja/inputLock.js"
import { isIntangible } from "../ninja/intangible.js"
import { lifeFraction } from "../ninja/lifeShare.js"
import { hasRinnegan } from "../ninja/playerData.js"
import { isShielded, lowerShield, raiseShield } from "../ninja/shield.js"
import { fail, msg, t as text } from "../ninja/text.js"

// Rinnegan: bastões negros, Ningendo, Naraka (o Rei do Inferno) e Tengai Shinsei. Os do Caminho Deva e o Preta
// ficam em jutsus/rinnegan.js.

const NEEDS_RINNEGAN = { error: text("needs_rinnegan") }
const PURPLE = { red: 0.45, green: 0.2, blue: 0.85 }
const MAGENTA = { red: 0.85, green: 0.12, blue: 0.75 }
const SOUL = { red: 0.7, green: 0.88, blue: 1 }
const isPlayer = entity => entity instanceof mc.Player
const heightOf = target => target.getHeadLocation().y - target.location.y
const chestOf = target => up(target.location, heightOf(target) * 0.6)
const pitchOf = dir => Math.asin(Math.max(-1, Math.min(1, dir.y))) * 180 / Math.PI
const remove = entity => { try { if (entity?.isValid()) entity.remove() } catch { } }
const giveChakra = (player, chakra) => player.setProperty("fox:chakra", Math.min(player.getProperty("fox:chakra_max"), player.getProperty("fox:chakra") + chakra))
const isHere = (target, player, dim) => canHurt(target, player) && target.dimension.id === dim.id

// Dentro do Susanoo Perfeito, quem leva o golpe é ele, e não o jogador na cabeça
function bodyOf(target) {
    const mount = target.getComponent("minecraft:riding")?.entityRidingOn
    return mount?.typeId === "fox:susanoo_perfeito" ? mount : target
}

// Quem está na mira: o que o olhar toca ou, se não tocar em ninguém, o mais perto do centro da tela
function aimedAt(player, reach, accept = () => true) {
    const eyes = player.getHeadLocation(), aim = player.getViewDirection(), dim = player.dimension
    const valid = target => canHurt(target, player) && accept(target)
    const isVisible = target => {
        const d = addVec(chestOf(target), eyes, -1), farAway = Math.hypot(d.x, d.y, d.z)
        return !dim.getBlockFromRay(eyes, normalize(d), { maxDistance: Math.max(0.1, farAway - 0.8), includePassableBlocks: false })
    }
    const touched = dim.getEntitiesFromRay(eyes, aim, { maxDistance: reach }).map(({ entity }) => entity).find(target => valid(target) && isVisible(target))
    if (touched) return touched
    return targetsIn(player, dim, eyes, reach).filter(accept).map(target => {
        const dir = normalize(addVec(chestOf(target), eyes, -1))
        return { target, center: dir.x * aim.x + dir.y * aim.y + dir.z * aim.z }
    }).filter(({ target, center }) => center > 0.94 && isVisible(target)).sort((a, b) => b.center - a.center)[0]?.target
}

// Prende por mais um tick. Jogador fica sem andar, mas continua mirando; os outros ficam no lugar
function holdStill(target, spot) {
    if (isPlayer(target)) lockMovement(target, 3)
    if (!isPlayer(target) || distanceBetween(target.location, spot) > 0.4) target.teleport(spot, { keepVelocity: false })
}

//-----------------BASTÕES NEGROS------------------------//
// pin: ticks preso. seal: ticks sem recuperar chakra agachado. gap: ticks entre um bastão e outro
const RODS = { damage: 3, count: 3, reach: 40, speed: 2.2, pin: 60, seal: 120, gap: 4 }
register({
    item: "rin_bastoes",
    settings: {
        damage_per_rod: [RODS, "damage"], rod_count: [RODS, "count", { min: 1, max: 12, integer: true }], range: [RODS, "reach", { min: 3, max: 100 }], speed: [RODS, "speed", { min: 0.2, max: 5 }],
        pinned_seconds: [RODS, "pin", { max: 30, x: 20 }], chakra_recharge_blocked_seconds: [RODS, "seal", { max: 120, x: 20 }],
    },
    cost: 25, cooldown: 8, gesture: "estender",
    prepare: player => hasRinnegan(player) ? {} : NEEDS_RINNEGAN,
    *execute(player) {
        const dim = player.dimension, rods = new Set(), pinned = new Map() // id do alvo -> { target, spot, until }
        try {
            yield 5
            for (let t = 0; ; t++) {
                if (t % RODS.gap === 0 && t / RODS.gap < RODS.count) rods.add(throwRod(player, dim, t / RODS.gap, pinned))
                for (const rod of rods) {
                    if (rod.step()) continue
                    remove(rod.entity)
                    rods.delete(rod)
                }
                for (const [id, { target, spot, until }] of pinned) {
                    if (mc.system.currentTick >= until || !isHere(target, player, dim)) { pinned.delete(id); continue }
                    if (canGrab(target)) holdStill(target, spot)
                    const wait = isPlayer(target) && t % 10 === 0 && rechargeWait(target)
                    if (wait) target.onScreenDisplay.setActionBar(msg("§5", text("rods.sealed", Math.ceil(wait / 20))))
                }
                if (!rods.size && !pinned.size && t >= RODS.gap * (RODS.count - 1)) return
                yield 1
            }
        } finally {
            for (const { entity } of rods) remove(entity)
        }
    },
})

// Um bastão sai de cada lado do corpo e todos vão para onde a mira está
function throwRod(player, dim, index, pinned) {
    const eyes = player.getHeadLocation(), front = frontOf(player), side = [0.45, -0.45, 0][index % 3]
    const pos = addVec(addVec(up(eyes, index % 3 === 2 ? 0.35 : -0.25), { x: -front.z, y: 0, z: front.x }, side), player.getViewDirection(), 0.8)
    const dir = normalize(addVec(aimPoint(player, RODS.reach), pos, -1)), rotation = { x: 0, y: yawOf(dir) }
    const entity = dim.spawnEntity("fox:bastao_negro", pos)
    const point = where => entity.isValid() && entity.teleport(where, { rotation })
    entity.setProperty("fox:inclinacao", pitchOf(dir))
    point(pos)
    sound(dim, "item.trident.throw", pos, 1.5, 1.3)
    sound(dim, "random.anvil_land", pos, 0.25, 1.8)

    let end = pos, host, relative, left
    const flight = projectileJutsu(player, {
        dim, pos, dir, speed: RODS.speed, reach: RODS.reach, radius: 0.6,
        onFly(p) {
            point(end = p)
            effect(dim, "fox:rin_faisca", p, 0.12, undefined, PURPLE)
        },
        onHit(p, target) {
            const wall = !target && dim.getBlockFromRay(p, dir, { maxDistance: RODS.speed + 1, includePassableBlocks: false })
            end = target ? addVec(chestOf(target), dir, -0.35)
                : wall ? addVec(p, dir, Math.max(0, distanceBetween(p, addVec(wall.block.location, { x: 0.5, y: 0.5, z: 0.5 })) - 1)) : p
            left = target ? Math.max(20, RODS.pin) : wall ? 40 : 0
            point(end)
            if (entity.isValid()) entity.setProperty("fox:cravada", true)
            sound(dim, "item.trident.hit_ground", end, 1.5, 1.2)
            effect(dim, "fox:rin_faisca", end, 0.35, undefined, PURPLE)
            if (!target || isAbsorbed(target)) return
            const free = !isShielded(target)
            hurt(player, target, RODS.damage)
            if (!free) return left = 0 // o domo desvia
            host = target
            relative = addVec(end, target.location, -1)
            if (RODS.pin > 0) pinned.set(target.id, { target, spot: pinned.get(target.id)?.spot ?? { ...target.location }, until: mc.system.currentTick + RODS.pin })
            const victim = isPlayer(target) ? target : target.getComponent("minecraft:rideable")?.getRiders?.()[0]
            if (RODS.seal > 0 && victim && isPlayer(victim)) blockRecharge(victim, RODS.seal)
        },
    })
    return {
        entity,
        step() { // false quando este bastão acabou
            if (!entity.isValid()) return false
            if (left === undefined) {
                flight.next()
                return true
            }
            if (host) {
                if (!host.isValid() || host.dimension.id !== dim.id) return false
                point(addVec(host.location, relative)) // vai junto com o corpo
            }
            return left-- > 0
        },
    }
}

//-----------------NINGENDO: ARRANCAR A ALMA------------------------//
// weak: com esta parte da vida (%) ou menos, o dano é o alto
const HUMAN = { damage: 6, weakDamage: 20, weak: 35, reach: 4 }
register({
    item: "rin_ningendo",
    settings: { damage: [HUMAN, "damage"], damage_on_low_health: [HUMAN, "weakDamage"], low_health_percent: [HUMAN, "weak", { max: 100 }], range: [HUMAN, "reach", { min: 2, max: 20 }] },
    cost: 35, cooldown: 15, gesture: "alma",
    prepare(player) {
        if (!hasRinnegan(player)) return NEEDS_RINNEGAN
        const aimed = aimedAt(player, HUMAN.reach)
        return aimed ? { target: bodyOf(aimed) } : fail("aim_target", HUMAN.reach)
    },
    *execute(player, { target }) {
        const dim = player.dimension, small = canGrab(target) && !isShielded(target), size = Math.min(3, Math.max(0.5, heightOf(target) / 1.62))
        const hand = () => addVec(up(player.location, 1.35), frontOf(player), 0.9)
        const spot = { ...target.location }
        /** @type {mc.Entity | undefined} */
        let soul
        const hold = () => {
            lockMovement(player, 3)
            if (small) holdStill(target, spot)
        }
        try {
            sound(dim, "mob.warden.sonic_charge", player.location, 0.8, 1.7)
            for (let t = 0; t < 7; t++) { // a mão segura a cabeça
                if (!isHere(target, player, dim)) return
                hold()
                yield 1
            }
            if (isAbsorbed(target)) return
            sound(dim, "mob.evocation_illager.prepare_summon", target.location, 1.2, 1.3)
            soul = dim.spawnEntity("fox:alma", spot)
            soul.setProperty("fox:tamanho", size)
            const yaw = target.getRotation().y
            soul.teleport(spot, { rotation: { x: 0, y: yaw } })
            for (let t = 1; t <= 14; t++) { // a alma sai do corpo, presa pela mão
                if (!isHere(target, player, dim) || !soul.isValid()) return
                hold()
                const way = addVec(hand(), chestOf(target), -1), f = (t / 14) ** 1.6
                soul.teleport(up(addVec(spot, { ...way, y: 0 }, f * 0.55), f * 0.45 * size), { rotation: { x: 0, y: yaw + Math.sin(t * 1.9) * 7 } })
                if (t % 3 === 0) effect(dim, "fox:rin_faisca", chestOf(target), 0.4 * size, undefined, SOUL)
                yield 1
            }
            const weak = lifeFraction(target) * 100 <= HUMAN.weak
            hurt(player, target, weak ? HUMAN.weakDamage : HUMAN.damage)
            sound(dim, "mob.vex.death", spot, 1.5, 0.6)
            if (weak) sound(dim, "mob.warden.sonic_boom", spot, 0.6, 1.6)
            effect(dim, "fox:rin_faisca", chestOf(target), 0.9 * size, undefined, SOUL)
            const from = { ...soul.location }
            for (let t = 1; t <= 6; t++) { // e some na mão
                if (!soul.isValid()) return
                const f = t / 6, end = hand()
                soul.setProperty("fox:tamanho", Math.max(0.05, size * (1 - f)))
                soul.teleport(addVec(from, addVec(end, from, -1), f), { rotation: { x: 0, y: yaw + f * 200 } })
                yield 1
            }
            effect(dim, "fox:rin_faisca", hand(), 0.3, undefined, SOUL)
        } finally {
            remove(soul)
        }
    },
})

//-----------------NARAKA: O REI DO INFERNO------------------------//
// Toque: agarra quem está na mira e tira uma parte da vida atual, sem influência de atributo nenhum.
// Segurar: engole o jogador na mira, ou quem usou, e o devolve curado.
const JUDGE = { percent: 50, reach: 16, cooldown: 25 }
const RESTORE = { percent: 100, reach: 12, extra: 120, inside: 30 }
const KING = { scale: 1.5, rise: 12, away: 2.2, close: 0.3, lunge: 5, sink: 14 } // blocos no tamanho 1, e ticks
const BAD_EFFECTS = ["bad_omen", "blindness", "darkness", "fatal_poison", "hunger", "infested", "levitation", "mining_fatigue", "nausea", "oozing", "poison", "slowness", "weakness", "weaving", "wind_charged", "wither"]

register({
    item: "rin_naraka", cost: 60, cooldown: 120, holdable: true, gesture: "invocar", // recarga de quando é segurado
    settings: {
        tap_cooldown_seconds: [JUDGE, "cooldown", { max: 3600 }], tap_range: [JUDGE, "reach", { min: 2, max: 60 }], tap_current_health_damage_percent: [JUDGE, "percent", { max: 100 }],
        held_extra_chakra_cost: [RESTORE, "extra"], held_range: [RESTORE, "reach", { min: 2, max: 60 }], held_health_restored_percent: [RESTORE, "percent", { max: 100 }],
    },
    prepare: player => hasRinnegan(player) ? { aimed: aimedAt(player, JUDGE.reach) } : NEEDS_RINNEGAN,
    *execute(player, { aimed }, pressed) {
        const dim = player.dimension
        const giveUp = (...message) => { // nada aconteceu: devolve o chakra
            pressed.cooldown = 1
            giveChakra(player, this.cost)
            player.sendMessage(msg("§c", ...message))
        }
        sound(dim, "mob.warden.sonic_charge", player.location, 1, 0.7)
        for (let t = 0; t < 9; t += 3) {
            effect(dim, "fox:rin_faisca", up(player.location, 0.2), 0.9, undefined, MAGENTA)
            yield 3
        }
        if (pressed.holding()) {
            if (player.getProperty("fox:chakra") <= RESTORE.extra) return giveUp(text("error.low_chakra", this.cost + RESTORE.extra))
            const patient = aimedAt(player, RESTORE.reach, isPlayer) ?? player
            if (patient.getComponent("minecraft:riding")) return giveUp(text("naraka.riding"))
            spendMore(player, RESTORE.extra)
            return yield* restore(player, dim, patient)
        }
        pressed.letGo = true
        pressed.cooldown = JUDGE.cooldown
        const target = aimedAt(player, JUDGE.reach) ?? (aimed && isHere(aimed, player, dim) ? aimed : undefined)
        if (!target) return giveUp(text("error.aim_target", JUDGE.reach))
        yield* judge(player, dim, bodyOf(target))
    },
})

const flat = v => Math.hypot(v.x, v.z) > 0.05 ? normalize({ x: v.x, y: 0, z: v.z }) : { x: 0, y: 0, z: 1 }

// O Rei sobe do chão atrás de quem vai morder, de frente para ele, avança, fecha a boca e depois volta para o chão.
// face: para onde ele olha. hold(spot): prende a vítima a cada tick, false = ela se foi. bite: o que a mordida faz
function* summonKing(dim, place, face, { size = 1, closed, hold, bite }) {
    const scale = KING.scale * size, rotation = { x: 0, y: yawOf(face) }
    const at = away => addVec(place, face, -away * size)
    const king = dim.spawnEntity("fox:rei_inferno", at(KING.away))
    const go = away => king.isValid() && king.teleport(at(away), { rotation })
    try {
        king.setProperty("fox:tamanho", scale)
        king.setProperty("fox:boca", 1)
        go(KING.away)
        sound(dim, "mob.warden.emerge", place, 2, 1.3)
        sound(dim, "mob.wither.spawn", place, 0.5, 0.6)
        effect(dim, "fox:fx_pedras", up(at(KING.away), 0.2), 2 * size)
        effect(dim, "fox:rin_poeira", up(at(KING.away), 0.2), 2 * size)
        for (let t = 0; t < KING.rise; t++) {
            if (!hold()) return
            if (t % 3 === 0) effect(dim, "fox:rin_faisca", up(at(KING.away), 0.2), 1.6 * size, undefined, MAGENTA)
            yield 1
        }
        sound(dim, "mob.ravager.roar", place, 2, 0.6)
        for (let t = 1; t <= KING.lunge; t++) {
            if (!hold()) return
            go(KING.away + (KING.close - KING.away) * (t / KING.lunge) ** 1.5)
            yield 1
        }
        king.setProperty("fox:boca", 0)
        yield 3
        if (!hold()) return
        sound(dim, "mob.ravager.bite", place, 2.5, 0.5)
        sound(dim, "random.anvil_land", place, 0.6, 0.5)
        effect(dim, "fox:rin_faisca", up(place, 1.2 * size), 1 * size, undefined, MAGENTA)
        bite()
        for (let t = 0; t < closed; t++) {
            if (!hold()) break
            if (t % 10 === 9) sound(dim, "mob.ravager.bite", place, 1, 0.4)
            yield 1
        }
        if (king.isValid()) king.setProperty("fox:boca", 1)
        sound(dim, "mob.enderdragon.flap", place, 1.5, 0.5)
        for (let t = 1; t <= 6; t++) {
            hold()
            go(KING.close + (KING.away - KING.close) * t / 6)
            yield 1
        }
        yield 4
    } finally {
        if (king.isValid()) {
            king.setProperty("fox:boca", 0)
            king.setProperty("fox:saindo", true)
            sound(dim, "mob.warden.dig", place, 1.5, 1.3)
            mc.system.runTimeout(() => remove(king), KING.sink)
        }
    }
}

// O chão embaixo de alguém no ar: o Rei sobe de lá e o traz para baixo
const footing = (dim, target) => {
    const { x, y, z } = target.location
    return { x, y: groundAt(dim, { x, y, z }, 0.5, 12) ?? y, z }
}

function* judge(player, dim, target) {
    const small = canGrab(target) && !isShielded(target), place = small ? footing(dim, target) : { ...target.location }
    yield* summonKing(dim, place, flat(addVec(player.location, place, -1)), {
        size: Math.min(3, Math.max(1, heightOf(target) / 2.2)), closed: 10,
        hold() {
            if (!isHere(target, player, dim) || isAbsorbed(target)) return false
            if (small) holdStill(target, place)
            return true
        },
        bite: () => hurtShare(player, target, JUDGE.percent),
    })
}

function* restore(player, dim, patient) {
    const self = patient.id === player.id, place = footing(dim, patient)
    // quem usa em si vê o Rei de frente; no aliado, ele sobe do outro lado, virado para quem usou
    const face = self ? flat(addVec({ x: 0, y: 0, z: 0 }, frontOf(player), -1)) : flat(addVec(player.location, place, -1))
    const guarded = !isShielded(patient) && !isIntangible(patient)
    if (guarded) raiseShield(patient, () => { }) // lá dentro nada o fere
    if (!self) player.onScreenDisplay.setActionBar(msg("§d", text("naraka.restoring", patient.name)))
    try {
        yield* summonKing(dim, place, face, {
            closed: RESTORE.inside,
            hold() {
                if (!patient.isValid() || patient.dimension.id !== dim.id || patient.getComponent("minecraft:health").currentValue <= 0) return false
                holdStill(patient, place)
                return true
            },
            bite: () => heal(patient),
        })
    } finally {
        if (guarded) lowerShield(patient)
    }
}

function heal(patient) {
    const health = patient.getComponent("minecraft:health")
    health.setCurrentValue(Math.min(health.effectiveMax, Math.max(health.currentValue, health.effectiveMax * RESTORE.percent / 100)))
    for (const name of BAD_EFFECTS) try { patient.removeEffect(name) } catch { } // nem toda versão do jogo tem todos
    try { patient.extinguishFire(true) } catch { }
    putOutBlackFire(patient)
    freeRecharge(patient)
    effect(patient.dimension, "fox:rin_faisca", up(patient.location, 1), 1.2, undefined, { red: 1, green: 0.8, blue: 1 })
    sound(patient.dimension, "beacon.power", patient.location, 1.5, 1.2)
    patient.onScreenDisplay.setActionBar(msg("§d", text("naraka.restored")))
}

//-----------------TENGAI SHINSEI: O METEORO------------------------//
// height: de onde ele cai. fall: ticks até o chão. size: largura em blocos. MODEL: largura do modelo no tamanho 1
const METEOR = { damage: 20, edgeDamage: 6, radius: 22, size: 15, height: 70, fall: 70, reach: 60, crater: 14, depth: 6 }
const MODEL = 2
register({
    item: "rin_tengai",
    settings: {
        damage: [METEOR, "damage"], edge_damage: [METEOR, "edgeDamage"], damage_radius: [METEOR, "radius", { min: 3, max: 60 }], meteor_size_blocks: [METEOR, "size", { min: 3, max: 30 }],
        range: [METEOR, "reach", { min: 5, max: 100 }], fall_seconds: [METEOR, "fall", { min: 1, max: 15, x: 20 }],
        crater_radius: [METEOR, "crater", { max: 40 }], crater_depth: [METEOR, "depth", { max: 20 }],
    },
    cost: 200, cooldown: 120, gesture: "invocar",
    prepare(player) {
        if (!hasRinnegan(player)) return NEEDS_RINNEGAN
        const dim = player.dimension, aim = aimPoint(player, METEOR.reach), y = groundAt(dim, aim, 1.5, 40)
        if (y === undefined) return fail("aim_ground")
        const ground = { ...aim, y }, room = METEOR.height + METEOR.size / 2
        const ceiling = dim.getBlockFromRay(up(ground, 1.5), { x: 0, y: 1, z: 0 }, { maxDistance: room, includePassableBlocks: false })
        const height = ceiling ? ceiling.block.location.y - y - METEOR.size / 2 : METEOR.height
        return height < METEOR.size ? fail("no_room_meteor") : { ground, height }
    },
    *execute(player, { ground, height }) {
        const dim = player.dimension, half = METEOR.size / 2
        // cai inclinado, vindo de trás de quem usou, por cima da cabeça dele
        const lean = height < METEOR.height ? 0 : 0.35, back = flat(addVec(player.location, ground, -1))
        const at = y => up(addVec(ground, back, (y - half * 0.4) * lean), y)
        yield 8
        const meteor = dim.spawnEntity("fox:meteoro", at(height))
        try {
            meteor.setProperty("fox:tamanho", METEOR.size / MODEL)
            sound(dim, "mob.wither.spawn", player.location, 1.5, 0.5)
            const end = half * 0.4 // encosta com a parte de baixo enterrada
            for (let t = 1; t <= METEOR.fall; t++) {
                const f = t / METEOR.fall, y = height + (end - height) * (0.35 * f + 0.65 * f * f), pos = at(y)
                if (!meteor.isValid()) return
                meteor.teleport(pos)
                if (t % 2 === 0) effect(dim, "fox:ts_rastro", up(pos, half * 0.6), half)
                if (t % 6 === 0) effect(dim, "fox:rin_rochas", up(ground, 0.3), 6)
                if (t % 8 === 0) effect(dim, "fox:rin_poeira", up(ground, 0.2), 2 + f * 8)
                if (t % 10 === 0) {
                    sound(dim, "mob.enderdragon.flap", ground, 4, 0.4 + f * 0.3)
                    sound(dim, "random.explode", pos, 3, 0.3)
                }
                // quem está com o Caminho Preta o engole antes de ele bater
                if (y < half + 8 && targetsIn(player, dim, up(ground, 1), METEOR.radius).some(isAbsorbed)) return
                yield 1
            }
            impact(player, dim, ground)
            yield* breakGround(dim, ground)
        } finally {
            if (endedAbsorbed() && meteor.isValid()) effect(dim, "fox:rin_poeira", meteor.location, half)
            remove(meteor)
        }
    },
})

function impact(player, dim, ground) {
    const center = up(ground, 1)
    sound(dim, "random.explode", center, 8, 0.4)
    sound(dim, "mob.warden.sonic_boom", center, 6, 0.4)
    sound(dim, "mob.irongolem.crack", center, 5, 0.4)
    try { player.runCommand("camerashake add @a[r=80] 2.5 1.4 positional") } catch { }
    effect(dim, "fox:rin_anel", up(ground, 0.3), METEOR.radius)
    effect(dim, "fox:rin_poeira", up(ground, 0.3), METEOR.radius * 0.9)
    effect(dim, "fox:fx_pedras", up(ground, 0.5), 6)
    for (const target of targetsIn(player, dim, center, METEOR.radius)) {
        const d = addVec(target.location, ground, -1), near = 1 - Math.min(1, Math.max(0, Math.hypot(d.x, d.z) - METEOR.size / 2) / Math.max(1, METEOR.radius - METEOR.size / 2))
        hurt(player, target, METEOR.edgeDamage + (METEOR.damage - METEOR.edgeDamage) * near)
        shove(target, flat(d), 2 + near * 2.5, 0.5 + near * 0.5)
    }
    for (let i = 0; i < 16; i++) {
        const a = i / 16 * Math.PI * 2, strong = 0.5 + Math.random() * 0.6
        throwDebris(dim, up(ground, 2 + i % 3), { x: Math.cos(a) * strong, y: 0.6 + Math.random() * 0.5, z: Math.sin(a) * strong }, 1 + i % 2)
    }
}

// A cratera se abre enquanto a poeira corre para fora
function* breakGround(dim, ground) {
    let t = 0
    for (const reach of METEOR.crater > 0 && METEOR.depth > 0 ? devastate(dim, ground, METEOR.crater, METEOR.depth, 1.2) : []) {
        waveFront(dim, ground, reach * METEOR.radius / METEOR.crater, t++)
        yield 1
    }
    yield 6
}
