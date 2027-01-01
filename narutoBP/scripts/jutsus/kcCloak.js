import * as mc from "@minecraft/server"
import { aimedTarget, force, isAbsorbed, overpower, targetsIn, groundAt, up, distanceBetween, effect, shove, hurt, damageOf, frontOf, yawOf, normalize, aimPoint, register, sound, addVec, shakeCamera } from "./elements/base.js"
import { BEAST_CLOAKS, COMBAT, FORM_JUTSUS } from "../ninja/config.js"
import { activeForm } from "../ninja/playerData.js"
import { lockMovement } from "../ninja/inputLock.js"
import { bodyOf, canBeHeld, carry, heightOf, isGiant, widthOf } from "../ninja/strength.js"
import { fail, t } from "../ninja/text.js"

// Ataques dos mantos: o golpe de garras, os braços, as mãos, a rajada de vento e o agarrão. Em que formas eles aparecem fica em FORM_JUTSUS (config.js).

const formOf = player => String(player.getProperty("fox:modes"))
function missingForm(player, item) {
    const { forms } = FORM_JUTSUS.find(jutsu => jutsu.id === item)
    if (!forms.includes(formOf(player))) return fail("needs_form", t(`form.${forms[0]}`))
}
const chestOf = target => {
    const feet = target.location
    return { ...feet, y: (feet.y + target.getHeadLocation().y) / 2 + 0.2 }
}

// Golpe de garras: um corte de cada mão e um último com as duas. Os tempos seguem animation.kc_cloak4.garras.
const CLAWS = { reach: 2.4, radius: 3 }
const SLASHES = [ // wait: ticks até o corte. angles: inclinação de cada corte, em graus
    { wait: 4, angles: [40], damage: 0.8, scaleSize: 2.1, knockback: 0.3, height: 0.12 },
    { wait: 8, angles: [-40], damage: 0.8, scaleSize: 2.1, knockback: 0.3, height: 0.12 },
    { wait: 10, angles: [40, -40], damage: 1.4, scaleSize: 2.9, knockback: 2.6, height: 0.5 },
]

register({
    item: "manto_garras",
    settings: { damage_first_slash: [SLASHES[0], "damage"], damage_second_slash: [SLASHES[1], "damage"], damage_third_slash: [SLASHES[2], "damage"],
        radius: [CLAWS, "radius", { min: 1, max: 15 }] },
    cost: 12, cooldown: 2.5, noSeals: true,
    prepare: player => missingForm(player, "manto_garras"),
    *execute(player) {
        player.playAnimation("animation.kc_cloak4.garras", { blendOutTime: 0.15 })
        const boost = frontOf(player)
        if (player.isOnGround) shove(player, boost, 1.1, 0.12)
        for (const { wait, angles, damage, scaleSize, knockback, height } of SLASHES) {
            yield wait
            const { dimension: dim } = player, aim = player.getViewDirection()
            const center = addVec(up(player.getHeadLocation(), -0.25), aim, CLAWS.reach)
            const front = frontOf(player), side = { x: -front.z, y: 0, z: front.x }
            for (const yaw of angles) {
                const s = Math.sign(yaw), heading = normalize({ x: side.x * s, y: -0.7, z: side.z * s })
                effect(dim, "fox:ma_corte_luz", center, scaleSize, { x: yaw, y: 0, z: 0 })
                effect(dim, "fox:ma_corte", center, scaleSize, { x: yaw, y: 0, z: 0 })
                effect(dim, "fox:ma_fagulha", center, scaleSize * 0.7, heading)
                effect(dim, "fox:ma_farrapo", center, scaleSize * 0.7, heading)
            }
            const latest = angles.length > 1
            sound(dim, "mob.phantom.swoop", center, 1.6, latest ? 0.8 : 1.5)
            sound(dim, "item.trident.throw", center, 1.4, latest ? 0.6 : 0.9)
            if (latest) {
                sound(dim, "mob.ravager.roar", center, 1, 1.3)
                shakeCamera(player, 0.35, 0.25)
                const y = groundAt(dim, center, 1, 3)
                if (y !== undefined) effect(dim, "fox:ma_poeira", { ...center, y: y + 0.1 }, 1.2)
            }
            for (const target of targetsIn(player, dim, center, CLAWS.radius)) {
                hurt(player, target, damage)
                shove(target, front, knockback, height)
                tear(dim, addVec(chestOf(target), aim, -0.6), angles, latest ? 1 : 0.75)
            }
        }
    },
})

function tear(dim, pos, angles, scaleSize) {
    for (const yaw of angles) effect(dim, "fox:ma_marca", pos, scaleSize, { x: yaw, y: 0, z: 0 })
    effect(dim, "fox:ma_brilho", pos, scaleSize * 1.2)
    effect(dim, "fox:ma_farrapo", pos, scaleSize, { x: 0, y: 0.6, z: 0 })
    sound(dim, "mob.ravager.bite", pos, 1.3, 1.2)
}

//-----------------BRAÇOS E MÃOS DE CHAKRA------------------------//
// Só nos mantos 4 a 7. Os tempos seguem as animações braco_manto, mao_chao, braco_esticado e kc_cloak4.* do resource pack.

// strengthened = 1: o ninjutsu aumenta o dano, como nos outros jutsus. 0: sai exatamente o número do balance.js (só a armadura desconta)
const BONUS = { max: 1, integer: true }
function strike(player, target, damage, strengthened) {
    hurt(player, target, strengthened ? damage : damage * COMBAT.global / (damageOf(player, 1) || 1))
}
const HURT_GAP = 10 // ticks entre dois danos no mesmo alvo: antes disso o jogo ignora o segundo

const nearest = (targets, pos) => targets.sort((a, b) => distanceBetween(a.location, pos) - distanceBetween(b.location, pos))[0]
const isAlive = (target, dim) => !!target?.isValid() && target.dimension.id === dim.id && target.getComponent("minecraft:health").currentValue > 0
const halfHeight = target => isGiant(target) ? heightOf(target) / 2 : (target.getHeadLocation().y - target.location.y) / 2 + 0.1
// Segura o alvo num ponto. A queda lenta evita que o vaivém vire dano de queda
function holdAt(target, pos) {
    carry(target, pos)
    try { target.addEffect("slow_falling", 12, { showParticles: false }) } catch { }
}
const place = (entity, properties) => { for (const [name, value] of Object.entries(properties)) entity.setProperty(`fox:${name}`, value) }
const vanish = entity => { try { if (entity?.isValid()) entity.remove() } catch { } }

function slamHands(player) {
    player.playAnimation("animation.kc_cloak4.maos", { blendOutTime: 0.2 })
    sound(player.dimension, "mob.warden.sonic_charge", player.location, 1, 1.6)
}
function handsHitGround(player, dim, pos) {
    crack(dim, pos, 1.8)
    sound(dim, "mob.irongolem.crack", pos, 1.5, 0.6)
    shakeCamera(player, 0.4, 0.3)
}

// Dois braços: o chakra corre por baixo da terra e brota um braço de cada lado do alvo, que se fecham, seguram, apertam e arremessam.
// Em volta de um gigante, os braços têm o tamanho dele.
const ARMS = { reach: 32, step: 1.6, radius: 2.8, damage: 3, squeeze: 4, squeezes: 1, hold: 40, knockback: 2.2, strengthened: 1,
    side: 1.75, palm: 1.55, closeTick: 8, releaseTicks: 16 }

register({
    item: "manto_braco",
    settings: {
        impact_damage: [ARMS, "damage"], squeeze_damage: [ARMS, "squeeze"], squeezes: [ARMS, "squeezes", { max: 30, integer: true }],
        hold_seconds: [ARMS, "hold", { min: 0.5, max: 15, x: 20 }], range: [ARMS, "reach", { min: 4, max: 80 }], radius: [ARMS, "radius", { min: 1, max: 10 }],
        throw_knockback: [ARMS, "knockback", { max: 30 }], ninjutsu_increases_damage: [ARMS, "strengthened", BONUS],
    },
    cost: 35, cooldown: 8, noSeals: true, cooldownAtEnd: true,
    prepare(player) {
        const missing = missingForm(player, "manto_braco")
        if (missing) return missing
        const { dimension: dim } = player
        const aim = addVec(aimPoint(player, ARMS.reach), player.getViewDirection(), -0.6) // sai da frente da parede, não de dentro
        const target = aimedTarget(player, ARMS.reach, 3.5), where = target?.location ?? aim
        const y = groundAt(dim, where, 1.5, 14)
        return y === undefined ? fail("aim_ground") : { target, destination: { ...where, y } }
    },
    *execute(player, { target, destination }) {
        const { dimension: dim } = player
        slamHands(player)
        lockMovement(player, 32)
        yield 8

        // as mãos entram no chão
        let pos = addVec(player.location, frontOf(player), 1.9)
        pos.y = groundAt(dim, pos, 1.5, 3) ?? player.location.y
        handsHitGround(player, dim, pos)

        // corre por baixo da terra em duas trilhas, seguindo o alvo
        for (let t = 0; t < 40; t++) {
            if (isAlive(target, dim) && distanceBetween(target.location, destination) < 12) {
                const { x, y, z } = target.location
                destination = { x, y: groundAt(dim, { x, y, z }, 1.5, 14) ?? destination.y, z }
            }
            const missing = addVec(destination, pos, -1), farAway = Math.hypot(missing.x, missing.z)
            if (farAway <= ARMS.step) break
            const heading = { x: missing.x / farAway, y: 0, z: missing.z / farAway }
            pos = addVec(pos, heading, ARMS.step)
            pos.y = groundAt(dim, pos, 2.5, 6) ?? pos.y + Math.sign(missing.y) * Math.min(1, Math.abs(missing.y))
            for (const side of [-0.9, 0.9]) {
                const track = { x: pos.x - heading.z * side, y: pos.y, z: pos.z + heading.x * side }
                effect(dim, "fox:te_pedras", track, 0.55)
                effect(dim, "fox:ma_bolhas", up(track, 0.1), 0.6)
                if (t % 2 === 0) fissure(dim, track, 0.9)
            }
            if (t % 2 === 0) sound(dim, "dig.gravel", pos, 1.5, 0.6)
            yield 1
        }
        pos = destination
        const size = isAlive(target, dim) && isGiant(target) ? Math.min(8, Math.max(1, widthOf(target) / 2.8)) : 1
        const front = normalize({ ...addVec(pos, player.location, -1), y: 0 }), side = { x: -front.z, y: 0, z: front.x }
        // cada braço nasce na altura do chão dele, se não houver um degrau grande
        const bases = [-1, 1].map(s => {
            const base = addVec(pos, side, s * ARMS.side * size), y = groundAt(dim, base, 1.5, 3)
            return { ...base, y: y !== undefined && Math.abs(y - pos.y) <= 1 ? y : pos.y }
        })
        for (const base of bases) {
            fissure(dim, base, 1.2)
            effect(dim, "fox:ma_bolhas", up(base, 0.1), 1.2)
        }
        sound(dim, "mob.warden.dig", pos, 1.5, 1.6)
        yield 4

        const arms = []
        try {
            // brotam dos dois lados, virados um para o outro
            bases.forEach((base, i) => {
                const arm = dim.spawnEntity("fox:braco_manto", base)
                arms.push(arm)
                place(arm, { lado: i ? 0 : 1, tamanho: size }) // a da direita é a mão direita
                arm.teleport(base, { rotation: { x: 0, y: yawOf({ x: side.x * (i ? -1 : 1), z: side.z * (i ? -1 : 1) }) } })
                crack(dim, base, 1.8 * Math.min(3, size))
                effect(dim, "fox:ma_jorro", base, 1.8 * Math.min(3, size))
            })
            effect(dim, "fox:ma_onda", up(pos, 0.15), 4.5)
            sound(dim, "random.explode", pos, 1.6, 1.3)
            sound(dim, "mob.ravager.roar", pos, 2, 0.8)
            shakeCamera(player, 0.9, 0.5)
            yield 2
            const reached = () => targetsIn(player, dim, up(pos, 1.2), ARMS.radius)
            const chosen = nearest(reached().map(bodyOf).filter(target => canBeHeld(target) && !isAbsorbed(target)), pos), caught = chosen && overpower(player, chosen) ? chosen : undefined
            // dentro da garra, sem enfiar o alvo no teto
            const ceiling = dim.getBlockFromRay(up(pos, 0.5), { x: 0, y: 1, z: 0 }, { maxDistance: 6, includePassableBlocks: false })
            const lift = caught ? Math.max(0, Math.min(ARMS.palm - halfHeight(caught), ceiling ? ceiling.block.location.y - pos.y - halfHeight(caught) * 2 - 0.2 : 9)) : 0
            const palm = up(pos, lift)
            for (let t = 2; t < ARMS.closeTick; t++) {
                if (isAlive(caught, dim)) holdAt(caught, up(pos, lift * (t - 1) / (ARMS.closeTick - 2)))
                yield 1
            }

            // as garras se fecham
            sound(dim, "mob.ravager.bite", pos, 1.8, 0.7)
            effect(dim, "fox:ma_brilho", up(pos, ARMS.palm), 2)
            for (const victim of reached()) {
                strike(player, victim, ARMS.damage, ARMS.strengthened)
                tear(dim, chestOf(victim), [0], 1)
                if (victim.id !== caught?.id) shove(victim, normalize({ ...addVec(victim.location, pos, -1), y: 0 }), 1.2, 0.8)
            }

            // segura e aperta; o último aperto é logo antes de soltar
            const lastSqueeze = ARMS.hold - 4, squeezes = Math.min(ARMS.squeezes, Math.max(1, Math.floor(lastSqueeze / HURT_GAP))), gap = lastSqueeze / Math.max(1, squeezes)
            for (let t = 1, done = 0, open = 0; t <= ARMS.hold && isAlive(caught, dim); t++) {
                const squeezing = done < squeezes && t >= Math.floor(gap * (done + 1))
                if (squeezing) {
                    done++
                    open = t + 8
                    const body = chestOf(caught)
                    for (const arm of arms) if (arm.isValid()) place(arm, { fase: 1 })
                    strike(player, caught, ARMS.squeeze, ARMS.strengthened)
                    tear(dim, body, [35, -35], 1.2)
                    effect(dim, "fox:ma_jorro", body, 1.2)
                    effect(dim, "fox:ma_fumaca", body, 1.6)
                    sound(dim, "mob.irongolem.crack", body, 1.6, 0.7)
                    shakeCamera(player, 0.5, 0.3)
                    if (!isAlive(caught, dim)) break
                }
                if (t === open) for (const arm of arms) if (arm.isValid()) place(arm, { fase: 0 })
                const shake = t < open ? Math.sin(t * 2.4) * 0.06 : 0
                holdAt(caught, addVec(palm, side, shake))
                if (t % 4 === 0) effect(dim, "fox:ma_bolhas", chestOf(caught), 0.7)
                yield 1
            }

            // solta e afunda
            for (const arm of arms) if (arm.isValid()) place(arm, { fase: 2 })
            if (isAlive(caught, dim)) force(player, caught, front, ARMS.knockback, 0.7)
            sound(dim, "mob.phantom.swoop", pos, 1.6, 0.7)
            yield ARMS.releaseTicks
        } finally {
            arms.forEach(vanish)
        }
    },
})

// Rajada de vento: enche o peito e sopra um cone que arremessa quem estiver na frente.
const BREATH = { damage: 20, reach: 18, knockback: 9, lift: 0.8, spread: 0.7, strengthened: 1 } // spread: 1 = só em linha reta, 0 = meia volta
register({
    item: "manto_vento",
    settings: {
        damage: [BREATH, "damage"], range: [BREATH, "reach", { min: 3, max: 60 }], knockback: [BREATH, "knockback", { max: 50 }], knockback_height: [BREATH, "lift", { max: 5 }],
        ninjutsu_increases_damage: [BREATH, "strengthened", BONUS],
    },
    cost: 30, cooldown: 6, noSeals: true,
    prepare: player => missingForm(player, "manto_vento"),
    *execute(player) {
        const mouthOf = () => addVec(up(player.location, 1.25), frontOf(player), 1.2)
        player.playAnimation("animation.kc_cloak4.sopro", { blendOutTime: 0.2 })
        lockMovement(player, 26)
        sound(player.dimension, "mob.warden.sonic_charge", player.location, 1.2, 1.3)
        for (let t = 0; t < 10; t++) { // puxa o ar
            if (t % 2 === 0) effect(player.dimension, "fox:ma_vento_suga", mouthOf(), 0.6 + t * 0.05)
            yield 1
        }
        const { dimension: dim } = player, mouth = mouthOf(), dir = player.getViewDirection()
        sound(dim, "mob.enderdragon.growl", mouth, 1.4, 1.3)
        sound(dim, "mob.enderdragon.flap", mouth, 2, 0.6)
        sound(dim, "item.trident.riptide_3", mouth, 1.5, 0.7)
        shakeCamera(player, 0.8, 0.6)
        effect(dim, "fox:ma_brilho", mouth, 1.6)
        const hitTargets = new Set(), eyes = player.getHeadLocation()
        // a frente do vento avança; quem está mais longe é atingido depois
        for (let front = 2; ; front += 2) {
            const far = Math.min(front, BREATH.reach), center = addVec(mouth, dir, far)
            for (const back of [0.4, 1.4]) effect(dim, "fox:ma_vento", addVec(mouth, dir, Math.max(0.3, far - back)), 0.6 + far / 6, dir)
            effect(dim, "fox:ma_vento_anel", center, 0.5 + far / 8, dir)
            if (far > 3) effect(dim, "fox:ma_vento", addVec(mouth, dir, far * 0.4), 0.7 + far / 14, dir) // o sopro continua saindo da boca
            const y = groundAt(dim, center, 1, 4)
            if (y !== undefined) {
                effect(dim, "fox:te_poeira", { ...center, y: y + 0.2 }, 1.2)
                effect(dim, "fox:te_pedras", { ...center, y }, 0.8)
            }
            for (const target of targetsIn(player, dim, eyes, far + 1)) {
                const body = chestOf(target), toward = normalize(addVec(body, eyes, -1))
                const aligned = toward.x * dir.x + toward.y * dir.y + toward.z * dir.z
                if (hitTargets.has(target.id) || (aligned < BREATH.spread && !(aligned > 0 && distanceBetween(body, eyes) < 2.5))) continue
                hitTargets.add(target.id)
                strike(player, target, BREATH.damage, BREATH.strengthened)
                force(player, target, frontOf(player), BREATH.knockback, BREATH.lift)
                effect(dim, "fox:ma_vento_anel", body, 1.2, dir)
                effect(dim, "fox:ma_vento", body, 1, dir)
                sound(dim, "mob.enderdragon.hit", body, 1.4, 0.8)
            }
            if (front >= BREATH.reach) break
            yield 1
        }
    },
})

// Mãos em cadeia: brotam uma depois da outra, cada vez maiores, acompanhando o chão até uma parede ou um abismo.
const HANDS = { damage: 15, count: 8, spacing: 2.6, delay: 3, radius: 1.6, lift: 0.55, perTarget: 2, strengthened: 1 }
register({
    item: "manto_maos",
    settings: {
        damage_per_hand: [HANDS, "damage"], hands: [HANDS, "count", { min: 1, max: 40, integer: true }], blocks_between_hands: [HANDS, "spacing", { min: 1, max: 8 }],
        seconds_between_hands: [HANDS, "delay", { min: 0.05, max: 3, x: 20 }], hand_radius: [HANDS, "radius", { min: 0.5, max: 8 }], knockback_height: [HANDS, "lift", { max: 5 }],
        max_hands_per_target: [HANDS, "perTarget", { min: 1, max: 40, integer: true }], ninjutsu_increases_damage: [HANDS, "strengthened", BONUS],
    },
    cost: 45, cooldown: 10, noSeals: true, cooldownAtEnd: true,
    prepare: player => player.isOnGround || groundAt(player.dimension, player.location, 0.5, 3) !== undefined ? missingForm(player, "manto_maos") : fail("aim_ground"),
    *execute(player) {
        slamHands(player)
        lockMovement(player, 26)
        yield 8
        const { dimension: dim } = player, front = frontOf(player)
        let pos = { ...player.location, y: groundAt(dim, player.location, 0.5, 4) ?? player.location.y }
        handsHitGround(player, dim, addVec(pos, front, 1.6))

        const touches = new Map() // id -> { target, waiting, total, free }: quantas mãos pegaram cada alvo e quando ele pode sofrer dano de novo
        const settle = () => {
            const now = mc.system.currentTick
            for (const touch of touches.values()) {
                if (!touch.waiting || now < touch.free) continue
                touch.waiting--
                touch.free = now + HURT_GAP
                if (!isAlive(touch.target, dim)) continue
                strike(player, touch.target, HANDS.damage, HANDS.strengthened)
                tear(dim, chestOf(touch.target), [0], 1)
            }
        }
        for (let n = 0; n < HANDS.count; n++) {
            const next = addVec(pos, front, n ? HANDS.spacing : Math.max(2.2, HANDS.spacing)), y = groundAt(dim, next, 1.6, 4)
            const length = distanceBetween(next, pos)
            if (y === undefined || Math.abs(y - pos.y) > 3 || dim.getBlockFromRay(up(pos, 1.7), front, { maxDistance: length, includePassableBlocks: false })) break
            pos = { ...next, y }
            const size = 0.55 + 0.4 * n / Math.max(1, HANDS.count - 1)
            const hand = dim.spawnEntity("fox:mao_chao", pos) // some sozinha (timer da entidade)
            place(hand, { tamanho: size, lado: n % 2 })
            hand.teleport(pos, { rotation: { x: 0, y: yawOf(front) + (n % 2 ? 24 : -24) } })
            crack(dim, pos, 0.9 + size)
            effect(dim, "fox:ma_jorro", pos, 0.8 + size)
            sound(dim, "mob.warden.dig", pos, 1.4, 1.5 + n * 0.03)
            sound(dim, "random.explode", pos, 0.7, 1.6)
            shakeCamera(player, 0.25, 0.15)
            for (const target of targetsIn(player, dim, up(pos, 1), HANDS.radius)) {
                const touch = touches.get(target.id) ?? { target, waiting: 0, total: 0, free: 0 }
                touches.set(target.id, touch)
                if (touch.total >= HANDS.perTarget) continue
                touch.total++
                touch.waiting++
                shove(target, front, 0.2, HANDS.lift)
            }
            for (let t = 0; t < HANDS.delay; t++) {
                settle()
                yield 1
            }
        }
        while ([...touches.values()].some(touch => touch.waiting)) { // as mãos que pegaram o alvo juntas demais para o jogo contar
            settle()
            yield 1
        }
    },
})

// Agarrão: o braço se estica até a mira. Se pegar alguém, bate a pessoa no chão de um lado para o outro.
const GRAB = { damage: 10, slams: 4, slamTicks: 12, reach: 18, speed: 2.4, radius: 1.3, distance: 5, height: 4.5, strengthened: 1 }
const MAX_ARM = 27 // comprimento do modelo (geometry.braco_esticado)
register({
    item: "manto_agarrao",
    settings: {
        damage_per_slam: [GRAB, "damage"], slams: [GRAB, "slams", { min: 1, max: 30, integer: true }], seconds_per_slam: [GRAB, "slamTicks", { min: 0.5, max: 5, x: 20 }],
        range: [GRAB, "reach", { min: 3, max: 25 }], arm_blocks_per_second: [GRAB, "speed", { min: 5, max: 200, x: 0.05, decimal: true }], grab_radius: [GRAB, "radius", { min: 0.5, max: 5 }],
        slam_distance: [GRAB, "distance", { min: 3, max: 12 }], slam_height: [GRAB, "height", { min: 1, max: 12 }],
        ninjutsu_increases_damage: [GRAB, "strengthened", BONUS],
    },
    cost: 50, cooldown: 12, noSeals: true, cooldownAtEnd: true,
    prepare: player => missingForm(player, "manto_agarrao"),
    *execute(player) {
        const { dimension: dim } = player
        const shoulder = () => {
            const front = frontOf(player)
            return addVec(addVec(up(player.location, 1.2), front, 0.5), { x: -front.z, y: 0, z: front.x }, 0.45)
        }
        player.playAnimation("animation.kc_cloak4.agarrar", { blendOutTime: 0.2 })
        lockMovement(player, 20)
        sound(dim, "mob.warden.sonic_charge", player.location, 1, 1.8)
        yield 4

        const eyes = player.getHeadLocation(), view = player.getViewDirection()
        const sighted = aimedTarget(player, GRAB.reach, 2)
        let hand = shoulder(), goal = aimPoint(player, GRAB.reach)
        const arm = dim.spawnEntity("fox:braco_esticado", hand)
        const reachHand = grip => { // aponta e estica o braço do ombro até a mão
            lockMovement(player, 3) // enquanto o braço estiver para fora
            const from = shoulder(), line = addVec(hand, from, -1), length = Math.hypot(line.x, line.y, line.z)
            if (!arm.isValid()) return
            arm.teleport(from, { keepVelocity: false })
            place(arm, { comprimento: Math.min(MAX_ARM, length), fecha: grip })
            if (length > 0.3) place(arm, { giro: yawOf(line), inclinacao: -Math.asin(line.y / length) * 180 / Math.PI })
        }
        const inForm = () => BEAST_CLOAKS.includes(formOf(player))
        try {
            sound(dim, "mob.phantom.swoop", hand, 1.8, 0.8)
            sound(dim, "mob.ravager.roar", hand, 1.2, 1.3)

            // estica, corrigindo o rumo se o alvo andar
            let caught
            const limit = Math.ceil(GRAB.reach / GRAB.speed) + 6
            for (let t = 0; t < limit && !caught && inForm(); t++) {
                if (isAlive(sighted, dim) && distanceBetween(sighted.location, eyes) < GRAB.reach + 3) goal = chestOf(sighted)
                const missing = distanceBetween(goal, hand), travel = Math.min(GRAB.speed, missing), dir = normalize(addVec(goal, hand, -1))
                for (let done = 0; !caught && done < travel;) { // passo a passo, para não pular um alvo no caminho
                    const step = Math.min(0.8, travel - done)
                    hand = addVec(hand, dir, step)
                    done += step
                    caught = nearest(targetsIn(player, dim, hand, GRAB.radius).map(bodyOf), hand)
                }
                reachHand(0)
                effect(dim, "fox:ma_farrapo", hand, 0.6, view)
                if (missing <= travel) t = limit
                yield 1
            }

            if (caught) {
                const chest = chestOf(caught)
                reachHand(1)
                tear(dim, chest, [35, -35], 1)
                effect(dim, "fox:ma_jorro", chest, 1)
                sound(dim, "mob.ravager.bite", chest, 1.8, 0.7)
                if (isAbsorbed(caught)) strike(player, caught, GRAB.damage * GRAB.slams, GRAB.strengthened) // com a Gunbai erguida, tudo volta; no Caminho Preta, nada
                else if (!overpower(player, caught)) { // no criativo, ou sem chakra para erguer alguém tão forte: leva uma pancada
                    strike(player, caught, GRAB.damage, GRAB.strengthened)
                    sound(dim, "mob.irongolem.crack", chest, 1.6, 0.7)
                    shakeCamera(player, 0.5, 0.3)
                    yield 4
                } else yield* slamAround(player, dim, caught, inForm, (pos, grip) => {
                    hand = pos
                    reachHand(grip)
                })
            }

            // recolhe
            for (let t = 0; t < 10; t++) {
                const back = shoulder(), left = distanceBetween(hand, back)
                if (left < 0.8) break
                hand = addVec(hand, normalize(addVec(back, hand, -1)), Math.min(left, Math.max(2.5, left / 4)))
                reachHand(0.6)
                yield 1
            }
        } finally {
            vanish(arm)
        }
    },
})

const mix = (a, b, x) => ({ x: a.x + (b.x - a.x) * x, y: a.y + (b.y - a.y) * x, z: a.z + (b.z - a.z) * x })
function* slamAround(player, dim, caught, inForm, moveHand) {
    // um gigante balança mais longe, para não cair em cima de quem o segura, e o braço o pega pela parte de baixo
    const giant = isGiant(caught), middle = giant ? Math.min(6, halfHeight(caught)) : halfHeight(caught)
    const distance = giant ? Math.max(GRAB.distance, widthOf(caught) / 2 + 5) : GRAB.distance, height = giant ? Math.max(GRAB.height, heightOf(caught) * 0.35) : GRAB.height, size = giant ? Math.min(4, widthOf(caught) / 3) : 1
    let feet = { ...caught.location }
    for (let n = 0; n < GRAB.slams; n++) {
        // alterna os lados, sempre na frente de onde o jogador olha agora
        const turn = (n % 2 ? 1 : -1) * 38 * Math.PI / 180, look = frontOf(player), from = player.location
        const dir = { x: look.x * Math.cos(turn) - look.z * Math.sin(turn), y: 0, z: look.x * Math.sin(turn) + look.z * Math.cos(turn) }
        const wall = dim.getBlockFromRay(up(from, 1.2), dir, { maxDistance: distance + 1, includePassableBlocks: false })
        const room = wall ? Math.hypot(wall.block.location.x + 0.5 - from.x, wall.block.location.z + 0.5 - from.z) - 1.3 : distance
        const floor = addVec(from, dir, Math.max(1.5, Math.min(distance, room)))
        floor.y = groundAt(dim, floor, 1.2, 6) ?? from.y
        const ceiling = dim.getBlockFromRay(up(floor, 0.5), { x: 0, y: 1, z: 0 }, { maxDistance: 20, includePassableBlocks: false })
        const top = addVec(from, look, distance * 0.7)
        top.y = Math.max(floor.y + 0.5, Math.min(floor.y + height, ceiling ? ceiling.block.location.y - middle * 2 - 0.3 : Infinity))

        // sobe na primeira metade, desce até 3/4 e fica um instante no chão
        const start = feet, impact = Math.round(GRAB.slamTicks * 0.75), rise = Math.round(GRAB.slamTicks * 0.5)
        for (let t = 1; t <= GRAB.slamTicks; t++) {
            if (!isAlive(caught, dim) || !inForm()) return
            if (t === Math.max(1, impact - 9)) player.playAnimation("animation.kc_cloak4.bater", { blendOutTime: 0.15 }) // a pancada da animação é no tick 9
            const down = Math.min(1, (t - rise) / (impact - rise))
            feet = t <= rise ? mix(start, top, Math.sin(t / rise * Math.PI / 2)) : mix(top, floor, down * down)
            holdAt(caught, feet)
            moveHand(up(feet, middle), 1)
            if (t === rise) sound(dim, "mob.phantom.swoop", feet, 1.8, 0.6)
            if (t === impact) {
                strike(player, caught, GRAB.damage, GRAB.strengthened)
                crack(dim, floor, 1.7 * size)
                effect(dim, "fox:ma_onda", up(floor, 0.15), 3 * size)
                effect(dim, "fox:ma_jorro", floor, 1.3)
                effect(dim, "fox:ma_brilho", up(floor, 0.5), 2)
                sound(dim, "random.explode", floor, 1.3, 1.4)
                sound(dim, "mob.irongolem.crack", floor, 1.8, 0.6)
                shakeCamera(player, 0.7, 0.25)
            }
            yield 1
        }
    }
    if (isAlive(caught, dim)) force(player, caught, frontOf(player), 0.8, 0.4)
}

// Chão rachado em placas. A luz usa o mesmo desenho e o mesmo giro das fendas; giros de 90 graus mantêm os pixels alinhados aos blocos
function fissure(dim, pos, scaleSize) {
    const look = { x: Math.floor(Math.random() * 4) * 90, y: Math.floor(Math.random() * 2), z: 0 }
    effect(dim, "fox:ma_fenda", up(pos, 0.05 + Math.random() * 0.03), scaleSize, look)
    effect(dim, "fox:ma_fenda_luz", up(pos, 0.1), scaleSize, look)
}

function crack(dim, pos, scaleSize) {
    fissure(dim, pos, scaleSize * 1.15)
    effect(dim, "fox:ma_poeira", up(pos, 0.2), scaleSize * 0.8)
    effect(dim, "fox:te_pedras", pos, scaleSize * 0.8)
}

// Rasengan nos mantos: vermelho e maior (entity/jogador/player.entity.json).
// multiplier (rasenganBonus, em FORMS) só vale com JUTSU_BOOST.modes = 1 (config.js)
export function formRasengan(player) {
    const form = activeForm(player)
    return { sizeOf: form?.rasengan ?? 1, multiplier: 1 + (form?.rasenganBonus ?? 0) / 100 }
}

export function burstRasengan(target, strength) {
    const { dimension: dim } = target, pos = chestOf(target)
    effect(dim, "fox:rm_estouro", pos, strength)
    effect(dim, "fox:rm_anel", pos, strength)
    effect(dim, "fox:rm_risco", pos, strength)
    effect(dim, "fox:ma_brilho", pos, strength * 1.8)
    sound(dim, "random.explode", pos, 1.3, 1.5)
    sound(dim, "mob.warden.sonic_boom", pos, 1, 1.7)
}
