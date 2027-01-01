import { addVec, direction, effect, flatDist, groundBelow, hurt, projectileJutsu, shakeCamera, sound, victims } from "./common.js"
import { tune } from "../ninja/loadBalance.js"

// O tiro de vento da Kurama (kurama.js): ela puxa o ar e solta uma onda de choque pela boca, em linha reta até o alvo.
// Os tempos são os da animação animation.kurama.vento, em ticks: em 1.7 s ela escancara a boca, e o tiro sai em 1.8 s.
const LOCK = 26, FIRE = 36 // LOCK: a mira trava, e dá tempo de sair da frente
export const WIND_TICKS = 62

// min e max: a que distância do alvo ela atira. A boca fica 18 blocos à frente do corpo, então de mais perto o tiro nasceria atrás dele
// close: o mínimo depois de pular para longe, porque o alvo pode ter corrido atrás. leap: onde ela quer cair nesse pulo; reach: o maior pulo
// retreat: chance, por fase, de ela pular para longe só para atirar. rest: quanto da espera vale em cada fase
export const WIND = {
    damage: 18, cooldown: 160, min: 24, max: 60, close: 20, leap: 30, reach: 18,
    retreat: { 1: 0.35, 2: 0.45, 3: 0.5 }, rest: { 1: 1, 2: 0.8, 3: 0.6 },
}
tune(["kurama_boss"], { wind_damage: [WIND, "damage"], wind_cooldown_seconds: [WIND, "cooldown", { min: 1, max: 600, x: 20 }] })
const SHOT = { speed: 2, radius: 3, blast: 4 }

const up = (pos, y) => ({ x: pos.x, y: pos.y + y, z: pos.z })
const mouthAt = ({ boss, dir }, t) => up(addVec(boss.location, dir, t < 33 ? 13 : 18.4), 2.9)
const shapeOf = line => ({ dx: line.x, dy: line.y, dz: line.z })
/** radius: até onde o anel se abre, em blocos; speed: quanto ele avança, em blocos por segundo */
const ring = (dim, pos, line, radius, speed, seconds) => effect(dim, "fox:ku_tiro_onda", pos, { ...shapeOf(line), tam: radius, vel: speed, vida: seconds })

/** Nada de parede entre ela e o alvo? */
export function hasClearShot({ boss, target }) {
    const from = up(boss.location, 5), to = up(target.location, 1.5), reach = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) - 2
    return !boss.dimension.getBlockFromRay(from, direction(from, to), { maxDistance: reach, includePassableBlocks: false, includeLiquidBlocks: false })
}

/** turn(max): vira o corpo para o alvo, no máximo max graus */
export function windStep(fight, t, turn) {
    const { boss, target } = fight, dim = boss.dimension
    turn(t < LOCK ? 6 : 0)
    if (t === LOCK) fight.windAim = target?.isValid() && target.dimension.id === dim.id ? { ...target.location } : undefined
    const mouth = mouthAt(fight, t)
    if (t === 2) sound(dim, "mob.breeze.inhale", mouth, 6, 0.4)
    if (t === 14) sound(dim, "mob.breeze.inhale", mouth, 6, 0.3)
    if (t >= 4 && t < 31 && t % 2 === 0) effect(dim, "fox:ku_tiro_suga", mouth, { ...shapeOf(fight.dir), tam: 4 + t / 8 })
    if (t === FIRE) shoot(fight, mouth)
}

function shoot(fight, mouth) {
    const { boss, dir, windAim } = fight, dim = boss.dimension, struck = new Set()
    // quem correu para debaixo da cabeça leva o sopro ali mesmo, e o tiro segue reto
    const line = windAim && flatDist(boss.location, windAim) > 22 ? direction(mouth, up(windAim, 1)) : direction(mouth, up(addVec(mouth, dir, 30), -1.5))
    const strike = (target, way) => {
        if (struck.has(target.id)) return
        struck.add(target.id)
        hurt(boss, target, WIND.damage, way, 4.5, 0.6)
    }
    for (const front of [9, 13, 17]) for (const near of victims(boss, up(addVec(boss.location, dir, front), 1.5), 3.5)) strike(near, dir)

    for (const [radius, speed] of [[13, 4], [9, 18], [6, 36]]) ring(dim, mouth, line, radius, speed, 0.6) // o estouro na boca
    for (const side of [-5, 0, 5]) effect(dim, "fox:te_poeira", groundBelow(dim, addVec(mouth, { x: -dir.z, y: 0, z: dir.x }, side)), { tam: 3 })
    sound(dim, "mob.warden.sonic_boom", mouth, 6, 0.8)
    sound(dim, "mob.breeze.shoot", mouth, 6, 0.4)
    shakeCamera(boss, 1.6, 0.5)

    let before = mouth, way = line
    projectileJutsu(boss, mouth, line, {
        speed: SHOT.speed, radius: SHOT.radius,
        onFly: (pos, t) => {
            way = direction(before, pos) // um jogador pode tê-lo desviado
            before = pos
            ring(dim, pos, way, 5.5, SHOT.speed * 20, 0.14) // a frente da onda
            if (t % 2 === 0) ring(dim, pos, way, 7.5, 10, 0.45) // e as que ficam abertas para trás
            effect(dim, "fox:ku_tiro_vento", pos, { ...shapeOf(way), tam: 3.6 })
            const floor = groundBelow(dim, pos)
            if (t % 2 === 1 && pos.y - floor.y < 6) effect(dim, "fox:te_poeira", up(floor, 0.3), { tam: 2.4 })
            if (t % 6 === 3) sound(dim, "mob.breeze.shoot", pos, 2, 0.5)
        },
        onHit: (pos, hits) => {
            for (const hit of [...hits, ...victims(boss, pos, SHOT.blast)]) strike(hit, way)
            ring(dim, addVec(pos, way, -1.5), way, 13, 0, 0.5)
            effect(dim, "fox:ku_onda", up(groundBelow(dim, pos), 0.3), { vel: 22, vida: 0.45 })
            effect(dim, "fox:te_poeira", pos, { tam: 4 })
            effect(dim, "fox:te_pedras", pos, { tam: 2.4 })
            sound(dim, "random.explode", pos, 4, 0.8)
            sound(dim, "mob.breeze.shoot", pos, 4, 0.4)
        },
    })
}
