import * as mc from "@minecraft/server"
import { addVec, aimPoint, distanceBetween, effect, frontOf, groundAt, hurt, normalize, projectileJutsu, register, shakeCamera, shove, sound, targetsIn, up } from "./elements/base.js"
import { FORM_JUTSUS } from "../ninja/config.js"
import { asReturned, currentReturn } from "../ninja/gunbai.js"
import { lockMovement } from "../ninja/inputLock.js"
import { fail, t as text } from "../ninja/text.js"

// Bijuu Barrage (mantos 4 a 7): junta o chakra na boca e cospe uma corrente de tiros, um atrás do outro. Os pés ficam presos,
// mas a mira não: cada tiro sai para onde o jogador está olhando. Cada um estoura no que tocar, sem quebrar blocos.
// speed: blocos por tick. gap: ticks entre um tiro e outro. spread: desvio de cada tiro, em graus. charge: ticks até o primeiro
const ITEM = "manto_barragem"
const SHOTS = { damage: 2, splash: 1, radius: 2.5, count: 20, gap: 2, speed: 3, reach: 64, spread: 1.2, knockback: 0.5, charge: 10 }
const WIDTH = 0.7 // o quanto um tiro de raspão ainda pega
const HURT_GAP = 10 // ticks entre dois danos no mesmo alvo: antes disso o jogo ignora o segundo
const { forms } = FORM_JUTSUS.find(jutsu => jutsu.id === ITEM)
const inForm = player => forms.includes(String(player.getProperty("fox:modes")))
const play = (player, name, stopExpression) => player.playAnimation(`animation.kc_cloak4.barragem${name}`, { blendOutTime: 0.15, stopExpression })
const random = size => (Math.random() * 2 - 1) * size

// De onde o tiro parte de verdade: perto dos olhos, para passar por cima dos blocos baixos. Colado numa parede, sai de antes dela
function startOf(player) {
    const eyes = up(player.getHeadLocation(), -0.35), aim = player.getViewDirection()
    const wall = player.dimension.getBlockFromRay(eyes, aim, { maxDistance: 1.7, includePassableBlocks: false })
    return addVec(eyes, aim, wall ? 0.3 : 1.5)
}
// Onde a boca do manto aparece, de quatro. rise: de 0 (patas firmes) a 1 (erguido, com a carga pronta)
const mouthOf = (player, rise = 0) => addVec(addVec(up(player.location, 0.78 + 0.42 * rise), frontOf(player), 0.5), player.getViewDirection(), 0.6)

// Até onde a mira toca. Com o alvo colado, essa linha sairia torta: vale a direção do olhar
function aimFrom(player, start) {
    const goal = aimPoint(player, SHOTS.reach), slip = Math.tan(SHOTS.spread * Math.PI / 180)
    const dir = distanceBetween(goal, start) > 4 ? normalize(addVec(goal, start, -1)) : player.getViewDirection()
    return normalize({ x: dir.x + random(slip), y: dir.y + random(slip), z: dir.z + random(slip) })
}

function flightEffect(dim, name, pos, size, dir, values) {
    const vars = new mc.MolangVariableMap()
    vars.setFloat("variable.tam", size)
    for (const axis of ["x", "y", "z"]) vars.setFloat(`variable.d${axis}`, dir[axis])
    for (const [key, value] of Object.entries(values)) vars.setFloat(`variable.${key}`, value)
    try { dim.spawnParticle(name, pos, vars) } catch { } // chunk não carregado; é só visual
}
// O trecho que o tiro anda neste tick: a ponta corre de um lado ao outro, e o risco fica no ar atrás dela
function streak(dim, from, to, way) {
    const step = addVec(to, from, -1), length = distanceBetween(from, to)
    if (length < 0.05 || step.x * way.x + step.y * way.y + step.z * way.z <= 0) return
    const dir = normalize(step), pace = SHOTS.speed * 20, middle = addVec(from, dir, length / 2)
    const flight = { vel: pace, vida: length / pace + 0.015 }
    flightEffect(dim, "fox:bb_tiro_luz", addVec(from, dir, 0.9), 1.15, dir, flight)
    flightEffect(dim, "fox:bb_tiro", from, 1.15, dir, flight)
    for (const name of ["bb_rastro", "bb_rastro_brasa"]) flightEffect(dim, `fox:${name}`, middle, 1, dir, { comp: length / 2 })
}

function burst(dim, pos, n) {
    const size = SHOTS.radius * 0.6
    if (n % 2 === 0) effect(dim, "fox:bb_onda", pos, size) // uma sim, outra não: a fila toda estoura quase no mesmo lugar
    for (const name of ["luz", "fumaca", "estouro_gomo", "estouro", "faisca", "brasa"]) effect(dim, `fox:bb_${name}`, pos, size)
    const y = groundAt(dim, pos, 0.5, SHOTS.radius)
    if (y !== undefined) {
        const ground = { ...pos, y: y + 0.1 }
        effect(dim, "fox:bb_onda_chao", ground, size)
        effect(dim, "fox:te_poeira", ground, size * 0.6)
        effect(dim, "fox:te_pedras", ground, size * 0.6)
    }
    sound(dim, "random.explode", pos, 1.4, 1.35 + random(0.15))
}

// Onde o tiro tocou neste passo: na face do bloco ou no corpo do alvo. undefined: não tocou em nada, acabou o alcance
function touchPoint(dim, pos, dir, target) {
    if (target) {
        const feet = target.location, body = { ...feet, y: (feet.y + target.getHeadLocation().y) / 2 }, gap = addVec(body, pos, -1)
        return addVec(pos, dir, Math.max(0, Math.min(SHOTS.speed, gap.x * dir.x + gap.y * dir.y + gap.z * dir.z)))
    }
    const wall = dim.getBlockFromRay(pos, dir, { maxDistance: SHOTS.speed + 0.3, includePassableBlocks: false })
    return wall && addVec(addVec(wall.block.location, wall.faceLocation), dir, -0.25)
}

/** wounds: o dano que cada alvo ainda tem a receber. Os tiros chegam mais depressa do que o jogo aceita dano, e nenhum se perde */
function fireShot(player, dim, pos, dir, wounds, n) {
    // o que se vê sai da boca e se junta ao caminho de verdade em poucos passos; a cauda do tiro não pode nascer dentro da cabeça
    const mouth = mouthOf(player), slip = addVec(mouth, pos, -1)
    let from = addVec(mouth, dir, 1)
    const wound = (target, damage) => {
        const back = currentReturn(), key = `${target.id} ${back?.by.id ?? ""}` // devolvido pela Gunbai, o dano é de outro
        const own = wounds.get(key) ?? { target, back, damage: 0, free: 0 }
        own.damage += damage
        own.dir = { ...dir }
        wounds.set(key, own)
    }
    return projectileJutsu(player, {
        dim, pos, dir, speed: SHOTS.speed, reach: SHOTS.reach, radius: WIDTH,
        onFly(now, t) {
            const seen = addVec(now, slip, Math.max(0, 1 - (t + 1) / 4))
            streak(dim, from, seen, dir)
            from = seen
        },
        onHit(now, target) {
            const point = touchPoint(dim, now, dir, target)
            if (!point) return
            streak(dim, from, point, dir)
            burst(dim, point, n)
            if (target) wound(target, SHOTS.damage)
            for (const other of targetsIn(player, dim, point, SHOTS.radius)) if (other.id !== target?.id) wound(other, SHOTS.splash)
        },
    })
}

function settle(player, dim, wounds) {
    const now = mc.system.currentTick
    for (const own of wounds.values()) {
        const { target, back, damage, dir } = own
        if (!damage || now < own.free) continue
        own.damage = 0
        own.free = now + HURT_GAP
        if (!target.isValid() || target.dimension.id !== dim.id) continue
        asReturned(back, () => {
            hurt(player, target, damage)
            if (SHOTS.knockback) shove(target, dir, SHOTS.knockback, 0.15)
        })
    }
}

function muzzle(player, dim, mouth, dir, n) {
    for (const name of ["boca_luz", "boca", "boca_risco"]) effect(dim, `fox:bb_${name}`, mouth, 0.6, dir)
    if (n % 2 === 0) effect(dim, "fox:bb_anel", addVec(mouth, dir, 0.5), 0.7, dir)
    sound(dim, "mob.ghast.fireball", mouth, 1.3, 1.5 + random(0.12))
    if (n % 2 === 0) sound(dim, "firework.blast", mouth, 1.2, 0.7)
    shakeCamera(player, 0.18, 0.12)
}

register({
    item: ITEM,
    settings: {
        damage_per_shot: [SHOTS, "damage"], splash_damage: [SHOTS, "splash"], explosion_radius: [SHOTS, "radius", { min: 0.5, max: 15 }],
        shots: [SHOTS, "count", { min: 1, max: 100, integer: true }], seconds_between_shots: [SHOTS, "gap", { min: 0.05, max: 2, x: 20 }],
        seconds_to_first_shot: [SHOTS, "charge", { min: 0.05, max: 5, x: 20 }], speed: [SHOTS, "speed", { min: 0.5, max: 8 }], range: [SHOTS, "reach", { min: 5, max: 120 }],
        spread_degrees: [SHOTS, "spread", { max: 30 }], knockback: [SHOTS, "knockback", { max: 20 }],
    },
    cost: 60, cooldown: 15, noSeals: true,
    prepare: player => inForm(player) ? undefined : fail("needs_form", text(`form.${forms[0]}`)),
    *execute(player) {
        const dim = player.dimension, gap = Math.max(1, Math.round(SHOTS.gap)), charge = Math.max(1, Math.round(SHOTS.charge))
        const flying = new Set(), wounds = new Map(), still = `q.has_property('fox:modes') ? q.property('fox:modes') != '${player.getProperty("fox:modes")}' : 1.0`
        lockMovement(player, charge + gap * SHOTS.count)
        play(player, "_carga")
        sound(dim, "mob.warden.sonic_charge", player.location, 1.2, 1.5)
        let posing = true
        const relax = () => {
            if (posing && player.isValid()) play(player, "_fim")
            posing = false
        }
        try {
            for (let t = 0; t < charge; t++) { // o chakra corre para a boca, e a esfera cresce
                const mouth = mouthOf(player, t / charge), size = 0.12 + 0.3 * t / charge
                effect(dim, "fox:bb_orbe", mouth, size)
                effect(dim, "fox:bb_orbe_luz", mouth, size)
                if (t % 2 === 0) effect(dim, "fox:bb_carga", mouth, 1.6)
                if (t % 4 === 0) effect(dim, "fox:bb_puxo", up(player.location, 0.15), 2.6)
                yield 1
            }
            for (let t = 0, n = 0; n < SHOTS.count || flying.size || [...wounds.values()].some(({ damage }) => damage); t++) {
                if (player.dimension.id !== dim.id) return
                if (n < SHOTS.count && !inForm(player)) n = SHOTS.count // saiu do manto: os que já estão no ar continuam
                if (n < SHOTS.count && t % gap === 0) {
                    const start = startOf(player), dir = aimFrom(player, start)
                    if (n === 0) play(player, "", still)
                    muzzle(player, dim, mouthOf(player), dir, n)
                    flying.add(fireShot(player, dim, start, dir, wounds, n))
                    n++
                }
                if (n >= SHOTS.count) relax()
                for (const shot of flying) if (shot.next().done) flying.delete(shot)
                settle(player, dim, wounds)
                yield 1
            }
        } finally {
            relax()
        }
    },
})
