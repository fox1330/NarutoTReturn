import * as mc from "@minecraft/server"
import { addVec, aimedTarget, aimPoint, canHurt, damageOf, distanceBetween, effect, frontOf, groundAt, hurt, grabStopped, normalize, priceAgainst, projectileJutsu, register, shakeCamera, shove, sound, spendMore, targetsIn, up, yawOf } from "./elements/base.js"
import { STRIKE, between, burst, crumble, phase, spawnSand } from "./elements/sandWave.js"
import { dealExact } from "../ninja/combat.js"
import { tryDodge } from "../ninja/dodge.js"
import { isHidden } from "../ninja/intangible.js"
import { tune } from "../ninja/loadBalance.js"
import { blockHit, pierceShield } from "../ninja/shield.js"
import { shukakuBody } from "../ninja/shukakuBody.js"
import { bodyOf, heightOf, holdStill, sealIn, stun, widthOf } from "../ninja/strength.js"
import { fail, msg, t as text } from "../ninja/text.js"

// Jutsus do modo Shukaku: o Renkuudan, a lança e a pirâmide. O Tanuki Neiri está em tanukiNeiri.js.
// Com o Shukaku no controle, quem faz os três é ele, no tamanho dele.
export const GROUP = ["jutsus", "Shukaku Mode"]
const MODE = "smode"
/** reach: quanto mais longe ele alcança. size: quanto o jutsu cresce */
const GIANT = { damage: 60, reach: 1.7, ball: 4.2, lance: 5.5 }
tune(GROUP, { extra_damage_inside_shukaku_percent: [GIANT, "damage", { max: 1000 }] })

export const needsMode = player => player.getProperty("fox:modes") === MODE || shukakuBody(player) ? undefined : fail("needs_form", text(`form.${MODE}`))
const ready = player => needsMode(player) ?? (shukakuBody(player)?.busy() ? fail("shukaku_busy") : undefined)
const stronger = (body, damage) => body ? damage * (1 + GIANT.damage / 100) : damage
const pitchOf = dir => Math.asin(Math.max(-1, Math.min(1, dir.y))) * 180 / Math.PI
const flat = (a, b) => normalize({ x: b.x - a.x, y: 0, z: b.z - a.z })
const rightOf = dir => ({ x: -dir.z, y: 0, z: dir.x })
/** O ponto entre a e b: k de 0 a 1 */
const near = (a, b, k) => addVec(a, addVec(b, a, -1), k)

//-----------------FUUTON: RENKUUDAN------------------------//
// Bate na barriga para comprimir o ar e cospe uma bola de vento, com a areia do corpo girando dentro dela
const BALL = { damage: 14, splash: 8, radius: 4.5, speed: 1.7, reach: 50, knockback: 2.6 }
register({
    item: "shukaku_renkuudan", tuneAt: [...GROUP, "Fuuton: Renkuudan"], inBody: true,
    settings: {
        damage: [BALL, "damage"], splash_damage: [BALL, "splash"], explosion_radius: [BALL, "radius", { min: 1, max: 30 }], range: [BALL, "reach", { min: 5, max: 100 }],
        speed: [BALL, "speed", { min: 0.2, max: 4 }], knockback: [BALL, "knockback", { max: 20 }],
    },
    cost: 45, cooldown: 5, noSeals: true,
    prepare: player => ready(player) ?? {},
    *execute(player) {
        const dim = player.dimension, body = shukakuBody(player), big = body ? GIANT.ball : 1, beats = body ? [8, 15] : [5, 10], fire = body ? 22 : 15
        if (body) body.act("renkuudan", 42)
        else player.playAnimation("animation.jutsu.renkuudan", { blendOutTime: 0.15 })
        const mouthAt = t => body ? body.point("renkuudan", t) : addVec(player.getHeadLocation(), player.getViewDirection(), 0.9)
        for (let t = 0; t < fire; t++) {
            if (body && !body.entity.isValid()) return
            const mouth = mouthAt(t)
            if (beats.includes(t)) { // o tapa na barriga: o ar sai em anel do corpo
                const belly = body ? up(addVec(body.entity.location, body.front(), 8.5), 10) : up(addVec(player.location, frontOf(player), 0.35), 1)
                effect(dim, "fox:rk_onda", belly, 1.1 * big)
                burst(dim, belly, 0.55 * big, [["nuvem", 1], ["graos", 0.8]])
                sound(dim, "mob.warden.heartbeat", belly, body ? 5 : 2, 1.3)
                sound(dim, "mob.ravager.step", belly, body ? 4 : 1.4, body ? 0.6 : 1)
                if (body) shakeCamera(player, 0.5, 0.2)
            }
            if (t > beats[0]) { // o ar comprimido vai enchendo a boca
                const k = (t - beats[0]) / (fire - beats[0])
                if (t % 2 === 0) effect(dim, "fox:ve_sugar", mouth, (0.6 + k * 0.6) * Math.min(big, 3.5))
                effect(dim, "fox:rk_bola", mouth, (0.1 + k * 0.45) * big)
                if (t === beats[1] + 1) sound(dim, "mob.breeze.inhale", mouth, body ? 4 : 1.6, body ? 0.6 : 1)
            }
            yield 1
        }
        const pos = mouthAt(fire), reach = BALL.reach * (body ? GIANT.reach : 1), dir = normalize(addVec(aimPoint(player, reach), pos, -1)), size = 0.8 * big
        sound(dim, "mob.breeze.shoot", pos, body ? 6 : 2, body ? 0.45 : 0.8)
        sound(dim, "mob.ghast.fireball", pos, body ? 4 : 1.2, body ? 0.4 : 0.7)
        effect(dim, "fox:ve_anel", pos, 1.1 * big, dir)
        effect(dim, "fox:rk_onda", pos, 1.3 * big)
        shakeCamera(player, body ? 1.2 : 0.4, 0.3)
        yield* projectileJutsu(player, {
            dim, pos, dir, speed: BALL.speed * (body ? 1.3 : 1), reach, radius: 1.3 * (body ? 2.4 : 1),
            onFly(p, t) {
                effect(dim, "fox:rk_bola", p, size)
                effect(dim, "fox:rk_casca", p, size)
                if (t % 3 === 0) effect(dim, "fox:ve_anel", p, size * 0.75, dir)
                if (t % 2 === 0) effect(dim, "fox:ar_rastro_nuvem", addVec(p, dir, -size), size * 1.2)
                const ground = t % 2 === 0 ? groundAt(dim, p, 0, 3 + big * 1.5) : undefined // o vento rasga o chão embaixo dela
                if (ground === undefined) return
                effect(dim, "fox:te_poeira", { ...p, y: ground + 0.2 }, 0.9 * Math.min(3, big))
                effect(dim, "fox:ar_espuma_graos", { ...p, y: ground + 0.3 }, 0.9 * Math.min(3, big), { x: -dir.x * 4, y: 4, z: -dir.z * 4 })
            },
            onHit(p, target) {
                const radius = BALL.radius * (body ? 1.8 : 1), wide = radius / 4.5
                effect(dim, "fox:rk_bola", p, size * 1.6)
                for (const [scale, wait] of [[3.4, 0], [4.6, 2], [5.6, 5]]) mc.system.runTimeout(() => effect(dim, "fox:rk_onda", p, scale * wide), wait)
                for (const axis of [{ x: 0, y: 1, z: 0 }, dir, rightOf(frontOf(player))]) effect(dim, "fox:ve_anel", p, 2.2 * wide, axis)
                for (let i = 0; i < 14; i++) {
                    const a = i / 14 * Math.PI * 2, out = normalize({ x: Math.cos(a), y: between(-0.2, 0.7), z: Math.sin(a) })
                    effect(dim, i % 2 ? "fox:ve_lufada" : "fox:ve_corte", addVec(p, out, radius * 0.45), (i % 2 ? 1.3 : 1.7) * wide, out)
                }
                burst(dim, p, wide, [["nuvem", 2.4], ["graos", 2], ["coroa", 1.5], ["anel", 3.2]])
                sound(dim, "mob.breeze.shoot", p, body ? 6 : 2.5, 0.5)
                sound(dim, "random.explode", p, body ? 5 : 2, body ? 0.6 : 1.1)
                shakeCamera(player, body ? 1.6 : 0.7, 0.35)
                if (target) hurt(player, target, stronger(body, BALL.damage))
                for (const other of targetsIn(player, dim, p, radius)) {
                    if (other.id !== target?.id) hurt(player, other, stronger(body, BALL.splash))
                    shove(other, distanceBetween(other.location, p) > 0.8 ? flat(p, other.location) : frontOf(player), BALL.knockback, 0.6)
                }
            },
        })
    },
})

//-----------------SAIKOU ZETTAI KOUGEKI: SHUKAKU NO HOKO------------------------//
// A lança mais dura que a areia faz: atravessa quem está no caminho, e nem escudo, nem armadura, nem resistência a seguram.
// Modelo areia_hoko: 9 blocos de comprimento no tamanho 1
const LANCE = { damage: 40, speed: 2.8, reach: 64, width: 1.2, targets: 5, size: 0.55, stuck: 34 }
register({
    item: "shukaku_hoko", tuneAt: [...GROUP, "Shukaku no Hoko"], inBody: true,
    settings: {
        damage: [LANCE, "damage"], range: [LANCE, "reach", { min: 5, max: 100 }], speed: [LANCE, "speed", { min: 0.5, max: 5 }], hit_width: [LANCE, "width", { min: 0.5, max: 6 }],
        max_targets: [LANCE, "targets", { min: 1, max: 30, integer: true }],
    },
    cost: 80, cooldown: 18, noSeals: true,
    prepare: player => ready(player) ?? {},
    *execute(player) {
        const dim = player.dimension, body = shukakuBody(player), fire = body ? 23 : 18, size = LANCE.size * (body ? GIANT.lance : 1), reach = LANCE.reach * (body ? GIANT.reach : 1)
        const width = LANCE.width * (body ? 2.6 : 1), damage = damageOf(player, stronger(body, LANCE.damage))
        // em cima do ombro direito, ou na mão dele
        const holdAt = t => {
            if (body) return body.point("hoko", t)
            const front = frontOf(player)
            return addVec(addVec(up(player.location, 2.15), rightOf(front), 0.55), front, t < 13 ? -0.35 : 0.4)
        }
        const show = (sand, pos, dir) => {
            sand.teleport(pos, { dimension: dim, rotation: { x: 0, y: yawOf(dir) } })
            sand.setProperty("fox:inclinacao", Math.max(-90, Math.min(90, pitchOf(dir))))
        }
        const aimFrom = pos => normalize(addVec(aimPoint(player, reach), pos, -1))
        if (body) body.act("hoko", 38)
        else player.playAnimation("animation.jutsu.hoko", { blendOutTime: 0.15 })
        let lance, flying = false
        try {
            sound(dim, "dig.sand", player.location, body ? 5 : 2.5, 0.5)
            sound(dim, "mob.warden.sonic_charge", player.location, body ? 4 : 1, 1.2)
            for (let t = 0; t < fire; t++) { // a areia sobe e se aperta até virar a lança
                if (body && !body.entity.isValid()) return
                const pos = holdAt(t), wide = body ? 5 : 1
                if (t === 2) lance = spawnSand(dim, "hoko", pos, size, yawOf(frontOf(player)))
                if (lance) {
                    if (!lance.isValid()) return
                    show(lance, pos, aimFrom(pos))
                }
                if (t < fire - 4 && t % 3 === 0) burst(dim, pos, wide, [["suga", 1.5], ["suga_nuvem", 1.2]])
                if (!body && t % 4 === 0) burst(dim, up(player.location, 0.1), 1, [["sobe", 0.9], ["rodeia", 1]])
                if (t === fire - 5) {
                    burst(dim, pos, wide, [["nuvem", 1], ["graos", 1]])
                    sound(dim, "mob.irongolem.crack", pos, body ? 5 : 2, 0.6)
                }
                yield 1
            }
            let pos = holdAt(fire)
            const dir = aimFrom(pos), struck = new Set()
            flying = true
            sound(dim, "item.trident.throw", pos, body ? 6 : 2.5, body ? 0.4 : 0.6)
            sound(dim, "mob.warden.sonic_boom", pos, body ? 4 : 1.2, body ? 0.6 : 1.3)
            burst(dim, pos, body ? 4 : 1, [["nuvem", 1.6], ["fitas", 1.3], ["graos", 1.4]])
            shakeCamera(player, body ? 1.5 : 0.6, 0.3)
            for (let traveled = 0, t = 0; traveled < reach; traveled += LANCE.speed, t++) {
                if (!lance.isValid()) return
                const wall = dim.getBlockFromRay(pos, dir, { maxDistance: LANCE.speed + 0.4, includePassableBlocks: false })
                const free = wall ? Math.min(LANCE.speed, distanceBetween(pos, addVec(wall.block.location, { x: 0.5, y: 0.5, z: 0.5 }))) : LANCE.speed
                for (let k = 0.5; k <= free + 0.5; k += 1) for (const target of targetsIn(player, dim, addVec(pos, dir, Math.min(k, free)), width).map(bodyOf)) {
                    if (struck.has(target.id) || struck.size >= LANCE.targets || !canHurt(target, player)) continue
                    struck.add(target.id)
                    if (!tryDodge(target, dir)) pierce(player, dim, target, damage, dir, body ? 3 : 1)
                }
                if (wall || struck.size >= LANCE.targets) return stick(player, dim, lance, addVec(pos, dir, free), dir, body ? 4 : 1)
                pos = addVec(pos, dir, LANCE.speed)
                show(lance, pos, dir)
                const tail = addVec(pos, dir, -4 * size)
                effect(dim, "fox:ar_rastro_nuvem", tail, body ? 5 : 1.5)
                effect(dim, "fox:ar_rastro", addVec(tail, dir, LANCE.speed / 2), body ? 4 : 1.4)
                if (t % 2 === 0) effect(dim, "fox:ar_graos", tail, body ? 3 : 0.9)
                yield 1
            }
            stick(player, dim, lance, pos, dir, body ? 4 : 1)
        } finally {
            if (lance?.isValid() && !flying) crumble([lance], 13)
            else if (lance?.isValid()) mc.system.runTimeout(() => crumble([lance], 13), LANCE.stuck)
        }
    },
})

function pierce(player, dim, target, damage, dir, wide) {
    const middle = up(target.location, Math.min(4, heightOf(target) / 2))
    pierceShield(target, () => dealExact(player, target, damage, "shukaku_hoko"))
    shove(target, normalize({ x: dir.x, y: 0, z: dir.z }), 1.6, 0.35)
    burst(dim, middle, wide, [["fitas", 1], ["graos", 1.3], ["nuvem", 1]])
    sound(dim, "item.trident.hit", middle, 3, 0.6)
    sound(dim, "mob.irongolem.crack", middle, 2, 0.8)
    shakeCamera(player, 0.6, 0.2)
}

// Crava, treme e racha o chão em volta
function stick(player, dim, lance, pos, dir, wide) {
    lance.teleport(addVec(pos, dir, -0.8 * wide), { rotation: { x: 0, y: yawOf(dir) } })
    phase(lance, STRIKE)
    burst(dim, pos, wide, [["jorro", 1.6], ["coroa", 1.1], ["torroes", 1.1], ["graos", 1.4], ["nuvem", 1.6]])
    sound(dim, "item.trident.hit_ground", pos, 4, 0.5)
    sound(dim, "random.explode", pos, 1.5 * Math.min(3, wide), 0.9)
    shakeCamera(player, 0.8, 0.25)
}

//-----------------SABAKU SOUTAISOU FUUIN------------------------//
// A areia corre até o alvo e sobe em três camadas, uma por cima da outra, até virar uma pirâmide com as marcas do Shukaku.
// Modelo areia_piramide: 8 blocos de base por 6 de altura no tamanho 1. CLOSES são os ticks de cada camada em animation.areia_piramide.surgir
const TOMB = { layer: 5, press: 20, reach: 30, ticks: 140 }
const CLOSES = [8, 22, 36], PRESS = 45
register({
    item: "shukaku_fuuin", tuneAt: [...GROUP, "Sabaku Soutaisou Fuuin"], inBody: true,
    settings: {
        damage_per_layer: [TOMB, "layer"], final_damage: [TOMB, "press"], sealed_duration_seconds: [TOMB, "ticks", { min: 3, max: 60, x: 20 }], range: [TOMB, "reach", { min: 3, max: 64 }],
    },
    cost: 90, cooldown: 25, noSeals: true,
    prepare(player) {
        const error = ready(player), body = shukakuBody(player)
        if (error) return error
        const reach = TOMB.reach * (body ? GIANT.reach : 1), target = aimedTarget(player, reach, body ? 5 : 3)
        if (!target) return fail("aim_target", Math.round(reach))
        const price = priceAgainst(player, this.cost, target)
        return price.error ? price : { target, extra: price.extra }
    },
    *execute(player, { target, extra }) {
        if (extra) spendMore(player, extra)
        const dim = player.dimension, body = shukakuBody(player)
        if (body) body.act("fuuin", 40)
        else player.playAnimation("animation.jutsu.fuuin", { blendOutTime: 0.2 })
        let tomb, sealed = false
        try {
            // a areia corre pelo chão, em dois braços que se fecham no alvo
            const from = body ? addVec(body.entity.location, body.front(), 12) : addVec(player.location, frontOf(player), 1.2)
            const steps = Math.max(5, Math.min(13, Math.round(distanceBetween(from, target.location) / 2.5)))
            sound(dim, "dig.sand", from, body ? 5 : 3, 0.5)
            for (let i = 0; i <= steps; i++) {
                if (!target.isValid()) return
                const k = i / steps, line = near(from, target.location, k), side = rightOf(flat(from, target.location)), open = Math.sin(k * Math.PI) * 2.4 * (body ? 2 : 1)
                for (const s of [-1, 1]) {
                    const p = addVec(line, side, open * s), ground = { ...p, y: groundAt(dim, p, 3, 8) ?? p.y }
                    burst(dim, up(ground, 0.15), body ? 1.8 : 1, [["rastro_nuvem", 2], ["coroa", 0.45], ["rastro", 2.2], ["sobe", 0.7]])
                }
                if (i % 2 === 0) sound(dim, "dig.sand", line, 2, 0.7)
                yield 1
            }
            if (!target.isValid() || target.dimension.id !== dim.id || grabStopped(player, target, stronger(body, TOMB.layer * 3 + TOMB.press))) return
            const spot = { ...target.location }, size = Math.min(8, Math.max(0.9, heightOf(target) / 4, widthOf(target) / 3.2, body ? 1.8 : 0)), high = 6 * size
            if (blockHit(target, damageOf(player, TOMB.layer), player)) { // o domo ou o escudo dele aguenta: a areia só escorre
                burst(dim, up(spot, 0.3), size, [["coroa", 1.2], ["graos", 1.5], ["nuvem", 1.2]])
                sound(dim, "dig.sand", spot, 3, 0.8)
                return
            }
            tomb = spawnSand(dim, "piramide", spot, size, yawOf(flat(spot, player.location)))
            sealed = true
            sound(dim, "mob.warden.dig", spot, 3, 0.7)
            for (let t = 0; t < TOMB.ticks; t++) {
                if (!target.isValid() || !tomb.isValid() || player.dimension.id !== dim.id || target.dimension.id !== dim.id || isHidden(target)) return
                holdStill(target, spot)
                sealIn(target, 3)
                if (!(target instanceof mc.Player)) stun(target, 3)
                const layer = CLOSES.indexOf(t)
                if (t < CLOSES[2] && t % 3 === 0) burst(dim, up(spot, 0.1), size * 3.4, [["sobe", 1], ["rodeia", 0.5]])
                if (layer >= 0) { // cada camada que fecha aperta a de baixo
                    const wide = size * (2 + layer)
                    burst(dim, up(spot, 0.3), wide, [["coroa", 1.1], ["poeira", 0.9], ["onda", 1.5], ["torroes", 0.5]])
                    burst(dim, up(spot, high * (0.5 + layer * 0.2)), size, [["graos", 1.6], ["cortina", 1.2]])
                    sound(dim, "dig.sand", spot, 5, 0.5 - layer * 0.06)
                    sound(dim, "random.explode", spot, 1.5, 1 - layer * 0.15)
                    shakeCamera(player, 0.5 + layer * 0.2, 0.25)
                    hurt(player, target, stronger(body, TOMB.layer))
                }
                if (t === PRESS) { // e no fim a pirâmide inteira se comprime, com o selo fechado
                    burst(dim, up(spot, high * 0.45), size, [["suga", 4.5], ["suga_nuvem", 3.6]])
                    burst(dim, up(spot, 0.3), size, [["anel", 7], ["onda", 7], ["jorro", 2.4], ["poeira", 4.5]])
                    sound(dim, "mob.irongolem.crack", spot, 4, 0.4)
                    sound(dim, "random.anvil_land", spot, 2, 0.5)
                    sound(dim, "random.explode", spot, 3, 0.55)
                    shakeCamera(player, 1.3, 0.45)
                    hurt(player, target, stronger(body, TOMB.press))
                }
                if (t > PRESS && t % 9 === 0) effect(dim, "fox:ar_cortina", up(spot, high * between(0.4, 0.8)), size * 1.2)
                if (t > PRESS && t % 24 === 0) burst(dim, up(spot, 0.2), size * 4, [["poeira", 0.8]])
                if (t % 20 === 0 && target instanceof mc.Player) target.onScreenDisplay.setActionBar(msg("§6", text("shukaku.sealed", Math.ceil((TOMB.ticks - t) / 20))))
                yield 1
            }
        } finally {
            if (tomb?.isValid()) {
                const spot = tomb.location, size = Number(tomb.getProperty("fox:tamanho")) || 1
                crumble([tomb], 24)
                if (sealed) {
                    burst(dim, up(spot, 2 * size), size, [["nuvem", 4], ["graos", 3], ["cortina", 3]])
                    burst(dim, up(spot, 0.2), size * 4, [["poeira", 1.2]])
                    sound(dim, "dig.sand", spot, 4, 0.6)
                }
            }
        }
    },
})
