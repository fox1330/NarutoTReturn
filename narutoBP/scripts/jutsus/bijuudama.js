import { absorb, absorberNear } from "../ninja/absorb.js"
import * as mc from "@minecraft/server"
import { targetsIn, groundAt, up, effect, shove, hurt, frontOf, normalize, sound, addVec, shakeCamera } from "./elements/base.js"
import { BEAST_CLOAKS } from "../ninja/config.js"
import { asReturned, attackerOf, fanOnPath, isGuarded, turnBack } from "../ninja/gunbai.js"
import { tuneJutsu } from "../ninja/loadBalance.js"
import { explodeBijuudama } from "./explosion.js"
import { createBall } from "./bijuudamaBall.js"

// Bijudama do jogador (mantos 4 a 7): voa em linha reta e explode no que tocar, ou no ponto da trajetória em que passa mais perto de um alvo (near, em blocos).
// Todo o dano sai daqui: o impacto do entities/jutsus/bijudama.json não fere.
// cast: ticks da carga até o disparo. cooldown: segundos, contados do começo da carga; igual ao do items/jutsus/bijudama.json
export const BIJUUDAMA = { radius: 13, damage: 14, cooldown: 10, near: 4, cast: 40 }
const ANIMATION = 102 // ticks da animação kc_cloak4.bijudama até o disparo, na velocidade normal
export const castSpeed = () => ANIMATION / BIJUUDAMA.cast // vai para fox:cast_speed, que acelera a animação no resource pack
tuneJutsu("bijudama_item", { cooldown_seconds: [BIJUUDAMA, "cooldown", { min: 1, max: 3600 }], cast_seconds: [BIJUUDAMA, "cast", { min: 0.5, max: 10, x: 20 }], damage: [BIJUUDAMA, "damage"], explosion_radius: [BIJUUDAMA, "radius", { min: 3, max: 40 }],
    explode_near_target_distance: [BIJUUDAMA, "near", { max: 20 }] }) // 0: só explode encostando
const flying = new Map() // id da bijudama -> { jogador, bijudama, pos }

const RED = { red: 1, green: 0.16, blue: 0.26 }, BLUE = { red: 0.35, green: 0.66, blue: 1 } // chakra negro e chakra branco
const lerp = (a, b, x) => a + (b - a) * Math.max(0, Math.min(1, x))

// Efeitos da carga, no compasso da animação kc_cloak4.bijudama: junta o chakra, comprime, engole e abre a boca.
// t anda nos 102 ticks da animação, mais depressa quanto menor o cast; n conta os ticks de verdade.
// Só visual: quem dispara é o attacks.js.
export function chargeBijuudama(player) {
    let t = 0, n = 0, swallowed = false
    const ball = createBall(player.dimension)
    const speed = castSpeed()
    const tickRun = mc.system.runInterval(() => {
        const stop = () => {
            mc.system.clearRun(tickRun)
            ball.remove()
        }
        try {
            // nos primeiros ticks o jogo ainda devolve o "fox:attacks" antigo: setProperty só vale depois
            const released = n > 3 && player.getProperty("fox:attacks") !== "bijudama"
            if (t >= ANIMATION || !player.isValid() || released || !BEAST_CLOAKS.includes(player.getProperty("fox:modes"))) return stop()
            const dim = player.dimension, feet = player.location, front = frontOf(player), ground = up(feet, 0.1)
            const point = (farAway, high) => up(addVec(feet, front, farAway), high)
            if (t < 44) { // o chakra em volta é puxado para a esfera, que cresce
                const radius = lerp(0.08, 0.85, (t - 6) / 36), p = point(2, 1.4)
                if (t > 5) ball.show(p, radius)
                if (t < 38) effect(dim, "fox:bj_orbe", p, 3.4)
                if (n % 2 === 0) effect(dim, "fox:bj_risco", p, 2.8)
                if (n % 5 === 0) effect(dim, "fox:bj_redemoinho", p, 1.4 + radius * 1.6)
                if (n % 8 === 0) effect(dim, "fox:bj_puxo", ground, 5)
                if (n % 3 === 0) effect(dim, "fox:bj_levita", ground, 3.6)
                if (t > 16 && n % 4 === 0) effect(dim, "fox:bj_arco", p, radius)
            } else if (t < 66) { // comprime e vai para a boca
                const x = (t - 44) / 22, p = point(lerp(2, 1.15, x * x), lerp(1.4, 0.98, x * x)), radius = lerp(0.85, 0.26, x)
                ball.show(p, radius)
                if (n % 4 === 0) effect(dim, "fox:bj_aperto", p, radius)
                if (n % 3 === 0) effect(dim, "fox:bj_arco", p, radius * 1.3)
                if (n % 2 === 0) effect(dim, "fox:bj_risco", p, 1.8)
                if (n % 4 === 0) effect(dim, "fox:bj_levita", ground, 3)
            } else if (t < 94) { // engoliu: a fumaça vaza pela boca e o chão treme
                const p = point(1.1, 0.85)
                if (!swallowed) {
                    swallowed = true
                    ball.show(p, 0)
                    effect(dim, "fox:bj_engole", ground, 4)
                    effect(dim, "fox:bj_chao", ground, 2.4)
                    shakeCamera(player, 0.25, Math.max(0.3, 1.3 / speed))
                }
                if (n % 3 === 0) effect(dim, "fox:bj_vapor", p)
                if (n % 5 === 0) effect(dim, "fox:bj_arco", p, 0.5)
                if (n % 5 === 0) effect(dim, "fox:bj_levita", ground, 3)
            } else { // abre a boca, com a esfera saindo na mira
                const x = (t - 94) / 7, aim = player.getViewDirection(), p = addVec(up(player.getHeadLocation(), -0.35), aim, lerp(1.3, 2.2, x))
                ball.show(p, lerp(0.3, 0.85, x))
                effect(dim, "fox:bj_risco", p, 2.4)
                if (n % 3 === 0) effect(dim, "fox:bj_aperto", p, 0.9)
            }
            t += speed
            n++
        } catch (error) { // sem isto, um defeito aqui some com a carga sem deixar rastro
            stop()
            if (player.isValid()) console.error("carga da bijuudama:", error)
        }
    })
}

function fireShot(dim, pos, dir) {
    effect(dim, "fox:bj_tiro_risco", pos, 1, dir)
    effect(dim, "fox:bj_tiro_fumaca", pos, 1, dir)
    for (const [farAway, scaleSize] of [[0, 1.6], [2.5, 1.2], [5, 0.8]]) effect(dim, "fox:bj_tiro_anel", addVec(pos, dir, farAway), scaleSize, dir)
    const y = groundAt(dim, pos, 1, 4)
    if (y !== undefined) effect(dim, "fox:bj_chao", { ...pos, y: y + 0.2 }, 3)
}

// Em voo, a esfera e o rastro são da entidade (entity/jutsus/bijudama.json); daqui saem os dois fios de chakra, as ondas e a poeira
function flightEffects(state, step, farAway) {
    const { dim, t } = state, heading = normalize(step)
    const side = Math.hypot(heading.x, heading.z) > 0.05 ? normalize({ x: -heading.z, y: 0, z: heading.x }) : { x: 1, y: 0, z: 0 }
    const high = { x: side.y * heading.z - side.z * heading.y, y: side.z * heading.x - side.x * heading.z, z: side.x * heading.y - side.y * heading.x }
    const center = up(state.pos, 0.5)
    for (let i = 0; i < 3; i++) {
        const yaw = (t + i / 3) * 0.9, axis = addVec(center, heading, farAway * i / 3)
        for (const [phase, color] of [[0, RED], [Math.PI, BLUE]]) {
            const p = addVec(addVec(axis, side, Math.cos(yaw + phase) * 1.15), high, Math.sin(yaw + phase) * 1.15)
            effect(dim, "fox:bj_fio", p, 0.48, undefined, color)
        }
    }
    if (t % 4 === 1) effect(dim, "fox:bj_onda_voo", center, 1, heading)
    if (t % 2 === 0) {
        const y = groundAt(dim, center, 0, 4)
        if (y !== undefined) effect(dim, "fox:bj_chao", { ...center, y: y + 0.2 }, 1.8)
    }
}

export function trackBijuudama(player, bijuudama) {
    fireShot(bijuudama.dimension, up(bijuudama.location, 0.5), player.getViewDirection())
    flying.set(bijuudama.id, { player, bijuudama, dim: bijuudama.dimension, pos: { ...bijuudama.location }, t: 0 })
}

// A Gunbai devolve a bijuudama: a mesma esfera volta, e explode em quem a lançou
function meetFan(state, now, step, farAway) {
    const { player, bijuudama, dim } = state, shooter = state.back?.by ?? player
    if (farAway < 0.05 || !player.isValid()) return false
    const dir = normalize(step), guard = fanOnPath(dim, up(now, 0.5), dir, farAway, shooter, BIJUUDAMA.near, "bijudama_item")
    if (!guard) return false
    state.back = turnBack(guard, player, shooter, up(now, 0.5), dir)
    const projectile = bijuudama.getComponent("minecraft:projectile")
    if (projectile) projectile.owner = guard // senão ela não toca em quem a lançou
    bijuudama.clearVelocity()
    bijuudama.applyImpulse({ x: dir.x * farAway, y: dir.y * farAway, z: dir.z * farAway })
    Object.assign(state, { pos: now, t: 0 })
    return true
}

const explode = (id, pos) => asReturned(flying.get(id)?.back, () => burstAt(id, pos))
function burstAt(id, pos) {
    const state = flying.get(id)
    if (!state) return // já explodiu
    flying.delete(id)
    const { player, bijuudama, dim } = state
    try { if (bijuudama.isValid()) bijuudama.remove() } catch { }
    // chegou em quem está com o Caminho Preta: é sugada antes de explodir
    const absorber = absorberNear(dim, pos, attackerOf(player).id, Math.max(1.5, BIJUUDAMA.near))
    if (absorber) return absorb(absorber, state, "bijudama_item", undefined, pos, attackerOf(player))
    explodeBijuudama(dim, pos, BIJUUDAMA.radius)
    if (!player.isValid()) return
    for (const target of targetsIn(player, dim, pos, BIJUUDAMA.radius)) {
        const d = addVec(target.location, pos, -1), near = 1 - Math.min(1, Math.hypot(d.x, d.y, d.z) / BIJUUDAMA.radius)
        const guarded = isGuarded(target, "bijudama_item", attackerOf(player)) // explodiu na frente do leque: só o dano volta
        hurt(player, target, BIJUUDAMA.damage * (0.35 + 0.65 * near), "bijudama_item")
        if (!guarded) shove(target, normalize({ ...d, y: 0 }), 3 + near * 2, 0.9)
    }
}

// Onde explodir por estar perto de alguém: o ponto deste passo em que ela passa mais perto do alvo.
// Enquanto ainda está chegando mais perto, segue voando, para explodir o mais colada possível
function nearestPass({ player, bijuudama, dim, pos, t }, step, farAway) {
    if (!BIJUUDAMA.near || farAway < 0.05 || !player.isValid()) return
    const from = up(pos, 0.5), TOUCHING = 1.2
    let best
    for (const target of targetsIn(player, dim, addVec(from, step, 0.5), BIJUUDAMA.near + farAway)) {
        if (target.typeId === bijuudama.typeId) continue // ela mesma, ou outra no ar
        const feet = target.location, head = target.getHeadLocation().y
        const body = { ...feet, y: Math.max(feet.y, Math.min(head, from.y)) }, toBody = addVec(body, from, -1)
        const along = (toBody.x * step.x + toBody.y * step.y + toBody.z * step.z) / (farAway * farAway) // 0 = começo do passo, 1 = fim
        if (along < 0 && t < 2) continue // já estava atrás quando ela saiu
        const point = addVec(from, step, Math.max(0, Math.min(1, along))), distance = Math.hypot(point.x - body.x, point.y - body.y, point.z - body.z)
        if (distance > (along > 1 ? Math.min(TOUCHING, BIJUUDAMA.near) : BIJUUDAMA.near)) continue
        if (!best || distance < best.distance) best = { point, distance }
    }
    return best && up(best.point, -0.5)
}

mc.world.afterEvents.projectileHitBlock.subscribe(({ projectile, location }) => { if (projectile) explode(projectile.id, location) })
mc.world.afterEvents.projectileHitEntity.subscribe(event => {
    const { projectile, location } = event, state = projectile && flying.get(projectile.id)
    if (state && event.getEntityHit()?.entity?.id !== (state.back?.by ?? state.player).id) explode(projectile.id, location)
})

mc.system.runInterval(() => {
    for (const [id, state] of flying) {
        try {
            const { bijuudama, dim, pos } = state
            if (!bijuudama.isValid()) { // sumiu: bateu em algo, ou acabou o tempo dela no ar
                if (state.t < 55) explode(id, pos)
                else flying.delete(id)
                continue
            }
            const now = { ...bijuudama.location }, step = addVec(now, pos, -1), farAway = Math.hypot(step.x, step.y, step.z)
            if (meetFan(state, now, step, farAway)) continue
            if (state.player.isValid() && absorberNear(dim, now, (state.back?.by ?? state.player).id)) { // entrou no campo do Caminho Preta
                explode(id, now)
                continue
            }
            const close = asReturned(state.back, () => nearestPass(state, step, farAway))
            if (close) {
                explode(id, close)
                continue
            }
            // parou, ou vai bater antes do próximo tick
            const heading = farAway > 0.05 ? normalize(step) : undefined
            const wall = heading && dim.getBlockFromRay(up(now, 0.5), heading, { maxDistance: farAway + 0.6, includePassableBlocks: false })
            if (wall || (state.t > 3 && !heading)) {
                explode(id, now)
                continue
            }
            if (heading) flightEffects(state, step, farAway)
            state.pos = now
            state.t++
            if (state.t % 8 === 0) sound(dim, "mob.wither.shoot", now, 2, 0.5)
        } catch { flying.delete(id) } // chunk não carregado
    }
})
