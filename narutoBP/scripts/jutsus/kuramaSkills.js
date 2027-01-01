import { addVec, aimedTarget, aimPoint, distanceBetween, force, frontOf, grabStopped, groundAt, hurt, normalize, overpower, register, shakeCamera, shove, sound, targetsIn, up, yawOf } from "./elements/base.js"
import { KURAMA_MODE } from "../ninja/config.js"
import { lockMovement } from "../ninja/inputLock.js"
import { flicker } from "../ninja/intangible.js"
import { fx } from "../ninja/kuramaMode.js"
import { bodyOf, carry, heightOf, isGiant, widthOf } from "../ninja/strength.js"
import { fail, t as text } from "../ninja/text.js"

// Jutsus do modo Kurama: os braços de chakra, o Rasenrangan e o Shunshin. Sentir emoções negativas está em ninja/negativeSense.js.
// Os braços são a entidade fox:braco_kurama, que aponta e se estica do ombro até a mão; o Rasengan da mão é a propriedade fox:esfera.
const GROUP = ["jutsus", "Kurama Mode"]
const inMode = player => player.getProperty("fox:modes") === KURAMA_MODE
const needsMode = player => inMode(player) ? undefined : fail("needs_form", text(`form.${KURAMA_MODE}`))

const MAX_ARM = 27 // comprimento do modelo (geometry.braco_kurama), em blocos
const HURT_GAP = 10 // ticks entre dois danos no mesmo alvo: antes disso o jogo ignora o segundo
const isAlive = (target, dim) => !!target?.isValid() && target.dimension.id === dim.id && target.getComponent("minecraft:health").currentValue > 0
const middleOf = target => isGiant(target) ? Math.min(7, heightOf(target) * 0.4) : (target.getHeadLocation().y - target.location.y) / 2 + 0.2
const chestOf = target => up(target.location, middleOf(target))
const trail = (dim, from, to, values) => {
    const line = addVec(to, from, -1), comp = Math.hypot(line.x, line.y, line.z), dir = normalize(line)
    fx(dim, "rastro", from, { num: Math.min(60, 4 + comp * 2), comp, dx: dir.x, dy: dir.y, dz: dir.z, raio: 0.15, tam: 0.14, vida: 0.4, ...values })
}

//-----------------UM BRAÇO------------------------//
/** anchorOf: função que diz de onde, no corpo, ele sai agora */
function growArm(dim, anchorOf) {
    const entity = dim.spawnEntity("fox:braco_kurama", anchorOf())
    return {
        hand: anchorOf(),
        /** Põe o braço do corpo até a mão. grip: 0 aberta, 1 fechada. ball: tamanho do Rasengan */
        show(grip = 0, ball = 0) {
            if (!entity.isValid()) return
            const from = anchorOf(), line = addVec(this.hand, from, -1), length = Math.hypot(line.x, line.y, line.z)
            entity.teleport(from, { keepVelocity: false })
            entity.setProperty("fox:comprimento", Math.min(MAX_ARM, length))
            entity.setProperty("fox:fecha", grip)
            entity.setProperty("fox:esfera", ball)
            if (length < 0.3) return
            entity.setProperty("fox:giro", yawOf(line))
            entity.setProperty("fox:inclinacao", -Math.asin(line.y / length) * 180 / Math.PI)
        },
        /** Anda até o ponto; true quando chega */
        reach(goal, step) {
            const missing = distanceBetween(goal, this.hand)
            this.hand = missing <= step ? { ...goal } : addVec(this.hand, normalize(addVec(goal, this.hand, -1)), step)
            return missing <= step
        },
        remove() { try { if (entity.isValid()) entity.remove() } catch { } },
    }
}
// side: blocos para a direita; height: acima dos pés; front: à frente
const onBody = (player, side, height, front) => () => {
    const dir = frontOf(player)
    return addVec(addVec(up(player.location, height), dir, front), { x: -dir.z, y: 0, z: dir.x }, side)
}
function* foldArms(player, arms) {
    for (let t = 0; t < 10; t++) {
        let out = false
        for (const arm of arms) {
            const home = onBody(player, 0, 1.25, -0.1)()
            if (!arm.reach(home, Math.max(2, distanceBetween(home, arm.hand) / 3))) out = true
            arm.show(0.5)
        }
        if (!out) return
        lockMovement(player, 3)
        yield 1
    }
}

//-----------------BRAÇO DE CHAKRA------------------------//
// Agarra quem está na mira e o puxa até a frente do jogador. Agachado, arremessa para longe
const ARM = { damage: 8, reach: 24, speed: 3.2, radius: 1.5, pull: 2.4, knockback: 3, lift: 0.7, slam: 6 }
register({
    item: "kurama_braco", tuneAt: [...GROUP, "Bijuu Chakura Aamu"],
    settings: {
        grab_damage: [ARM, "damage"], throw_damage: [ARM, "slam"], range: [ARM, "reach", { min: 3, max: 25 }], grab_radius: [ARM, "radius", { min: 0.5, max: 5 }],
        arm_blocks_per_second: [ARM, "speed", { min: 5, max: 200, x: 0.05, decimal: true }], pull_blocks_per_second: [ARM, "pull", { min: 5, max: 200, x: 0.05, decimal: true }],
        throw_knockback: [ARM, "knockback", { max: 30 }], throw_height: [ARM, "lift", { max: 5 }],
    },
    cost: 30, cooldown: 4, noSeals: true, cooldownAtEnd: true,
    prepare: needsMode,
    *execute(player) {
        const { dimension: dim } = player
        player.playAnimation("animation.jutsu.estender", { blendOutTime: 0.2 })
        sound(dim, "mob.blaze.shoot", player.location, 1.2, 0.8)
        sound(dim, "mob.phantom.swoop", player.location, 1.6, 1.1)
        const eyes = player.getHeadLocation(), sighted = aimedTarget(player, ARM.reach, 2.5)
        let goal = aimPoint(player, ARM.reach), caught
        const arm = growArm(dim, onBody(player, 0.42, 1.25, 0.1))
        try {
            const limit = Math.ceil(ARM.reach / ARM.speed) + 6
            for (let t = 0; t < limit && !caught && inMode(player); t++) {
                if (isAlive(sighted, dim) && distanceBetween(sighted.location, eyes) < ARM.reach + 3) goal = chestOf(sighted)
                const before = arm.hand
                let there = false
                for (let done = 0; !caught && !there && done < ARM.speed; done += 0.8) { // passo a passo, para não pular ninguém no caminho
                    there = arm.reach(goal, Math.min(0.8, ARM.speed - done))
                    caught = targetsIn(player, dim, arm.hand, ARM.radius).map(bodyOf).sort((a, b) => distanceBetween(a.location, arm.hand) - distanceBetween(b.location, arm.hand))[0]
                }
                lockMovement(player, 3)
                arm.show(0)
                trail(dim, before, arm.hand)
                if (there) break
                yield 1
            }
            if (caught) yield* grabbed(player, dim, arm, caught)
            yield* foldArms(player, [arm])
        } finally {
            arm.remove()
        }
    },
})

function* grabbed(player, dim, arm, caught) {
    if (grabStopped(player, caught, ARM.damage + ARM.slam)) return
    const chest = chestOf(caught)
    arm.hand = chest
    arm.show(1)
    hurt(player, caught, ARM.damage)
    fx(dim, "clarao", chest, { tam: 1.4, vida: 0.2 })
    fx(dim, "onda", chest, { raio: 1.8, vida: 0.25 })
    sound(dim, "mob.ravager.bite", chest, 1.5, 0.9)
    sound(dim, "beacon.power", chest, 0.8, 1.9)
    yield 2
    if (!isAlive(caught, dim) || !overpower(player, caught)) return // no criativo, ou sem chakra para mover alguém tão forte
    const hold = feet => {
        carry(caught, feet)
        try { caught.addEffect("slow_falling", 12, { showParticles: false }) } catch { }
        arm.hand = up(feet, middleOf(caught))
        lockMovement(player, 3)
        arm.show(1)
    }
    const half = isGiant(caught) ? widthOf(caught) / 2 : 0
    let feet = { ...caught.location }
    if (player.isSneaking) { // ergue, gira e solta
        const start = feet, high = Math.min(3, roomAbove(dim, start, heightOf(caught)))
        for (let t = 1; t <= 6 && isAlive(caught, dim) && inMode(player); t++) {
            hold(up(start, high * Math.sin(t / 6 * Math.PI / 2)))
            yield 1
        }
        if (!isAlive(caught, dim)) return
        const view = player.getViewDirection()
        player.playAnimation("animation.jutsu.repelir_rapido", { blendOutTime: 0.15 })
        arm.show(0)
        yield 1 // o teleporte do último passo acaba antes do empurrão
        force(player, caught, frontOf(player), ARM.knockback, Math.max(0.2, ARM.lift + view.y * 0.6))
        trail(dim, chestOf(caught), addVec(chestOf(caught), frontOf(player), 4), { raio: 0.5, tam: 0.22, num: 26 })
        fx(dim, "onda", chestOf(caught), { raio: 2.6, vida: 0.3 })
        sound(dim, "mob.enderdragon.flap", caught.location, 1.8, 0.8)
        shakeCamera(player, 0.4, 0.25)
        yield HURT_GAP - 2
        if (isAlive(caught, dim)) hurt(player, caught, ARM.slam)
        return
    }
    for (let t = 0; t < 40 && isAlive(caught, dim) && inMode(player); t++) { // puxa até a frente do jogador
        const spot = addVec(player.location, frontOf(player), 2 + half), left = distanceBetween(spot, feet), step = Math.min(ARM.pull, left)
        const next = addVec(feet, normalize(addVec(spot, feet, -1)), step)
        next.y = Math.max(next.y, groundAt(dim, next, 1.6, 2) ?? next.y) // não o arrasta por dentro do chão
        trail(dim, up(feet, middleOf(caught)), up(next, middleOf(caught)), { tam: 0.18, raio: 0.3 })
        feet = next
        hold(feet)
        if (left - step < 0.4) break
        yield 1
    }
    sound(dim, "mob.irongolem.throw", player.location, 1.2, 1.2)
    yield 2
}
function roomAbove(dim, feet, height) {
    const ceiling = dim.getBlockFromRay(up(feet, 0.5), { x: 0, y: 1, z: 0 }, { maxDistance: height + 4, includePassableBlocks: false })
    return ceiling ? Math.max(0, ceiling.block.location.y - feet.y - height - 0.2) : 4
}

//-----------------RASENRANGAN------------------------//
// Vários braços saem das costas, cada um forma um Rasengan, e cada Rasengan vai num inimigo. Com mais braços do que inimigos,
// os que sobram batem de novo, um depois do outro
const VOLLEY = { arms: 6, damage: 14, reach: 14, charge: 20, speed: 2.6, radius: 1.8, knockback: 2.2, perTarget: 3 }
register({
    item: "kurama_rasenrangan", tuneAt: [...GROUP, "Rasenrangan"],
    settings: {
        damage_per_rasengan: [VOLLEY, "damage"], rasengans: [VOLLEY, "arms", { min: 1, max: 12, integer: true }], range: [VOLLEY, "reach", { min: 3, max: 25 }],
        seconds_to_form: [VOLLEY, "charge", { min: 0.2, max: 10, x: 20 }], arm_blocks_per_second: [VOLLEY, "speed", { min: 5, max: 200, x: 0.05, decimal: true }],
        explosion_radius: [VOLLEY, "radius", { min: 0.5, max: 8 }], knockback: [VOLLEY, "knockback", { max: 30 }], max_rasengans_per_target: [VOLLEY, "perTarget", { min: 1, max: 12, integer: true }],
    },
    cost: 90, cooldown: 14, noSeals: true, cooldownAtEnd: true,
    prepare: needsMode,
    *execute(player) {
        const { dimension: dim } = player, count = VOLLEY.arms, arms = []
        // abertos em leque por cima e dos lados, como no anime; a: 0 é o da esquerda, 1 o da direita
        const fan = Array.from({ length: count }, (_, i) => {
            const a = Math.PI * (0.06 + 0.88 * (count > 1 ? i / (count - 1) : 0.5)), far = i % 2 ? 2.3 : 2.7
            return { side: -Math.cos(a) * far, height: 1.35 + Math.sin(a) * far * 0.85 }
        })
        player.playAnimation("animation.jutsu.invocar", { blendOutTime: 0.2 })
        sound(dim, "beacon.activate", player.location, 1.4, 1.6)
        fx(dim, "onda", up(player.location, 0.2), { raio: 2.6, vida: 0.4 })
        try {
            for (const { side } of fan) arms.push(growArm(dim, onBody(player, Math.sign(side) * 0.32, 1.3, -0.16)))
            const ready = i => onBody(player, fan[i].side, fan[i].height, 0.15)()
            for (let t = 1; t <= VOLLEY.charge; t++) {
                if (!inMode(player)) return
                const out = Math.min(1, t / 6), ball = Math.max(0, Math.min(1, (t - 5) / Math.max(1, VOLLEY.charge - 6)))
                arms.forEach((arm, i) => {
                    const home = onBody(player, 0, 1.3, -0.1)()
                    arm.hand = addVec(home, addVec(ready(i), home, -1), Math.sin(out * Math.PI / 2))
                    arm.show(0, ball)
                    if (ball > 0 && (t + i) % 5 === 0) fx(dim, "rm_risco", arm.hand, { tam: 0.25 + ball * 0.2 })
                })
                lockMovement(player, 3)
                if (t % 5 === 0) sound(dim, "item.trident.riptide_1", player.location, 0.9, 0.9 + ball * 0.8)
                yield 1
            }
            yield* strikeAll(player, dim, arms, ready)
            yield* foldArms(player, arms)
        } finally {
            for (const arm of arms) arm.remove()
        }
    },
})

function* strikeAll(player, dim, arms, ready) {
    const eyes = player.getHeadLocation(), front = frontOf(player)
    const ahead = target => { const d = addVec(target.location, eyes, -1); return Math.hypot(d.x, d.z) < 2.5 || d.x * front.x + d.z * front.z > 0 } // quem está atrás não
    const targets = targetsIn(player, dim, eyes, VOLLEY.reach).filter(ahead).sort((a, b) => distanceBetween(a.location, eyes) - distanceBetween(b.location, eyes))
    // um Rasengan para cada um; os que sobram voltam ao primeiro, esperando o jogo aceitar outro dano nele
    const shots = arms.map((arm, i) => {
        const round = targets.length ? Math.floor(i / targets.length) : 0, target = targets.length && round < VOLLEY.perTarget ? targets[i % targets.length] : undefined
        const spread = (i - (arms.length - 1) / 2) * 1.5, side = { x: -front.z, y: 0, z: front.x }
        const ahead = addVec(addVec(up(player.location, 0.6), front, Math.min(6, VOLLEY.reach)), side, spread)
        return { arm, i, target, start: (target ? round * HURT_GAP : 0) + i % 3, goal: { ...ahead, y: (groundAt(dim, ahead, 3, 5) ?? ahead.y) + 0.3 }, state: "waiting" }
    })
    player.playAnimation("animation.jutsu.repelir_rapido", { blendOutTime: 0.15 })
    const lastHit = new Map() // id -> tick do último dano, para o jogo não ignorar o próximo
    const limit = VOLLEY.reach / VOLLEY.speed * 2 + HURT_GAP * arms.length + 20
    for (let t = 0; t < limit && shots.some(({ state }) => state !== "done"); t++) {
        if (!inMode(player)) return
        lockMovement(player, 3)
        for (const shot of shots) {
            const { arm, i, state, target } = shot
            if (state === "done") continue
            if (state === "back") {
                if (arm.reach(ready(i), VOLLEY.speed)) shot.state = "done"
                arm.show(0.3)
                continue
            }
            if (t < shot.start) {
                arm.hand = ready(i)
                arm.show(0, 1)
                continue
            }
            if (isAlive(target, dim)) shot.goal = chestOf(target)
            const before = arm.hand, there = arm.reach(shot.goal, VOLLEY.speed)
            arm.show(0, 1)
            trail(dim, before, arm.hand, { num: 7 })
            if (!there) continue
            burst(player, dim, arm.hand, lastHit, t)
            shot.state = "back"
        }
        yield 1
    }
}

function burst(player, dim, pos, lastHit, now) {
    for (const name of ["rm_estouro", "rm_anel", "rm_risco"]) fx(dim, name, pos, { tam: VOLLEY.radius * 0.6 })
    fx(dim, "clarao", pos, { tam: VOLLEY.radius * 1.1, vida: 0.25 })
    sound(dim, "random.explode", pos, 1.2, 1.5)
    sound(dim, "mob.warden.sonic_boom", pos, 0.7, 1.8)
    shakeCamera(player, 0.3, 0.2)
    for (const target of targetsIn(player, dim, pos, VOLLEY.radius)) {
        if (now - (lastHit.get(target.id) ?? -HURT_GAP) < HURT_GAP) continue
        lastHit.set(target.id, now)
        hurt(player, target, VOLLEY.damage)
        shove(target, normalize({ ...addVec(target.location, player.location, -1), y: 0 }), VOLLEY.knockback, 0.35)
    }
}

//-----------------SHUNSHIN NO JUTSU------------------------//
// Um avanço instantâneo para onde ele olha. Por um instante, nada o acerta
const FLICKER = { reach: 16, safe: 12 }
register({
    item: "kurama_shunshin", tuneAt: [...GROUP, "Shunshin no Jutsu"],
    settings: { range: [FLICKER, "reach", { min: 2, max: 60 }], untouchable_seconds: [FLICKER, "safe", { max: 10, x: 20 }] },
    cost: 15, cooldown: 2, noSeals: true,
    prepare(player) {
        const missing = needsMode(player)
        if (missing) return missing
        const spot = landing(player)
        return spot ? { spot } : fail("no_room")
    },
    *execute(player, { spot }) {
        const { dimension: dim } = player, from = { ...player.location }
        flicker(player, FLICKER.safe)
        player.teleport(spot, { rotation: player.getRotation() })
        // o rastro tem a altura do corpo
        for (const y of [0.3, 0.9, 1.5]) trail(dim, up(from, y), up(spot, y), { num: Math.min(70, 10 + distanceBetween(from, spot) * 4), raio: 0.28, tam: 0.2, vida: 0.55 })
        fx(dim, "clarao", up(from, 1), { tam: 1.5, vida: 0.2 })
        fx(dim, "onda", up(from, 0.15), { raio: 2.2, vida: 0.3 })
        fx(dim, "surto", spot, { num: 10, raio: 0.5, tam: 0.22, vel: 2.4, fora: 0.6 })
        sound(dim, "mob.enderdragon.flap", from, 1.4, 1.6)
        sound(dim, "mob.blaze.shoot", spot, 1, 1.5)
        yield 1
    },
})

// O ponto mais longe em que o corpo cabe, na linha do olhar
function landing(player) {
    const { dimension: dim } = player, eyes = player.getHeadLocation(), view = player.getViewDirection(), tall = eyes.y - player.location.y
    const wall = dim.getBlockFromRay(eyes, view, { maxDistance: FLICKER.reach, includePassableBlocks: false })
    const free = wall ? distanceBetween(eyes, addVec(wall.block.location, wall.faceLocation ?? { x: 0.5, y: 0.5, z: 0.5 })) : FLICKER.reach
    for (let d = free; d >= 1; d -= 0.5) {
        const feet = up(addVec(eyes, view, d), -tall)
        const floor = groundAt(dim, feet, 1.2, 0.2) // mirando o chão, pousa em cima dele
        if (floor !== undefined) feet.y = Math.max(feet.y, floor)
        if (fits(dim, feet)) return feet
    }
}
function fits(dim, { x, y, z }) {
    const { min, max } = dim.heightRange
    if (y < min || y + 2 >= max) return false
    for (const dx of [-0.3, 0.3]) for (const dz of [-0.3, 0.3]) for (const dy of [0.05, 1, 1.75]) {
        const block = dim.getBlock({ x: x + dx, y: y + dy, z: z + dz })
        if (!block || !(block.isAir || block.isLiquid || !isSolid(dim, block))) return false
    }
    return true
}
// plantas, tochas e outros blocos que se atravessam não barram
function isSolid(dim, block) {
    const { x, y, z } = block.location
    return !!dim.getBlockFromRay({ x: x + 0.5, y: y + 0.99, z: z + 0.5 }, { x: 0, y: -1, z: 0 }, { maxDistance: 0.98, includePassableBlocks: false })
}
