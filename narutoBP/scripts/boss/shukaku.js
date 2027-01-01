import * as mc from "@minecraft/server"
import { addVec, flatDist, pickRandom, direction, flatDirection, effect, sound, shakeCamera, notify, victims, hurt, repeatEvery, groundBelow, explosion, projectileJutsu, bijuudamaExplosion } from "./common.js"
import { createBall } from "../jutsus/bijuudamaBall.js"
import { tune } from "../ninja/loadBalance.js"
import { isShielded } from "../ninja/shield.js"
import { t as text } from "../ninja/text.js"
import { hasRoom } from "../ninja/jinchuuriki.js"
import { isHeld, isStunned } from "../ninja/strength.js"
import { waveAt } from "../ninja/repel.js"
import { gatherSand, sandRing } from "../jutsus/elements/sandWave.js"
import { POSES } from "./shukakuPoses.js"

// Luta contra o Shukaku. O JSON da entidade só cuida de andar e escolher alvo;
// quem decide, anima e aplica os ataques é este arquivo.
// Cada ataque liga a propriedade "fox:ataque", que o resource pack usa para animar, e bate onde a mão da animação está (shukakuPoses.js).

//-----------------CONFIGURAÇÃO------------------------//
const TYPE = "fox:shukaku"
const DAMAGE = { claw: 18, stomp: 20, slash: 14, roar: 2 }
// Daitoppa: o do jogador (jutsus/elements/wind.js) do tamanho de uma bijuu. start e end: os ticks em que ele sopra; pace: blocos por tick
const GUST = { damage: 26, reach: 46, knockback: 8, start: 28, end: 48, pace: 3.2, cooldown: 120 }
// Onda de areia: a mesma do Mugen Sajin Daitoppa (jutsus/elements/sandWave.js). start: o tick em que ele abre os braços
const RING = { damage: 16, radius: 30, knockback: 7, start: 23, speed: 1.7, cooldown: 160 }
// Bijuudama da fase final: damage é em quem ela toca; blast, em quem está em volta. charge: ticks até ela sair da boca
const BIJUUDAMA = { damage: 300, blast: 100, radius: 18, charge: 92, size: 5.6, cooldown: 400 }
tune(["shukaku_boss"], {
    claw_damage: [DAMAGE, "claw"], stomp_damage: [DAMAGE, "stomp"], side_slash_damage: [DAMAGE, "slash"], roar_damage: [DAMAGE, "roar"],
    daitoppa_damage: [GUST, "damage"], daitoppa_range: [GUST, "reach", { min: 10, max: 60 }], daitoppa_knockback: [GUST, "knockback", { max: 30 }],
    daitoppa_cooldown_seconds: [GUST, "cooldown", { max: 600, x: 20 }],
    sand_wave_damage: [RING, "damage"], sand_wave_radius: [RING, "radius", { min: 10, max: 45 }], sand_wave_knockback: [RING, "knockback", { max: 30 }],
    sand_wave_cooldown_seconds: [RING, "cooldown", { max: 600, x: 20 }],
    bijuudama_damage: [BIJUUDAMA, "damage"], bijuudama_explosion_damage: [BIJUUDAMA, "blast"], bijuudama_explosion_radius: [BIJUUDAMA, "radius", { min: 2, max: 40 }],
    bijuudama_cooldown_seconds: [BIJUUDAMA, "cooldown", { max: 600, x: 20 }],
})
// wait: ticks entre ataques. chainChance: chance de um golpe puxar outro (ver COMBOS). links: quantos golpes ele emenda
const PHASES = {
    1: { speed: 0.36, wait: 26, chainChance: 0.3, links: 1 },
    2: { speed: 0.44, wait: 16, chainChance: 0.55, links: 2 }, // abaixo de 50% de vida
    3: { speed: 0.5, wait: 10, chainChance: 0.65, links: 2 }, // abaixo de 30% de vida
}
const FAR = 24 // a partir daqui ele corre até o alvo
const NEAR = 12 // daqui para dentro ele para: é a distância em que os braços alcançam
const INTERRUPT = { damage: 30 } // durante a carga da bijudama
tune(["shukaku_boss"], { damage_to_interrupt_bijuudama: [INTERRUPT, "damage", { min: 1 }] })
// Com pouca vida ele cai exausto em vez de morrer: é a hora de selar (boss/sealing.js). below e recover em % da vida
export const EXHAUSTION = { enabled: 1, below: 10, ticks: 400, recover: 35, vulnerable: 0 }
tune(["shukaku_boss"], {
    exhausted_instead_of_dying: [EXHAUSTION, "enabled", { max: 1, integer: true }], exhausted_below_health_percent: [EXHAUSTION, "below", { min: 1, max: 90 }],
    exhausted_seconds: [EXHAUSTION, "ticks", { min: 1, max: 600, x: 20 }], health_percent_when_he_gets_up: [EXHAUSTION, "recover", { min: 1, max: 100 }],
    can_be_hurt_while_exhausted: [EXHAUSTION, "vulnerable", { max: 1, integer: true }],
})
const BACKFIRE_DAMAGE = 60 // a bijudama interrompida explode na boca dele
const FOG_RADIUS = 60
const FIGHT_RANGE = 64

// Tempos da queda (animation.shukaku.death): quando o corpo bate no chão, quando ele para e passa a repetir a pose caída
// (animation.shukaku.deathLoop), e quando a areia toma o corpo de quem está morrendo
const FALL = { land: 27, still: 60, end: 80 }

const fights = new Map() // id do boss -> estado da luta

//-----------------AUXILIARES------------------------//
/** Ponto do corpo dele em blocos: frente, esquerda e altura */
function bodyPoint({ boss, dir }, [front, left, height]) {
    const { x, y, z } = boss.location
    return { x: x + dir.x * front + dir.z * left, y: y + height, z: z + dir.z * front - dir.x * left }
}
/** Onde a mão ou a boca (part) está no tick t do ataque */
function limb(fight, attack, part, t) {
    const path = POSES[attack][part], i = Math.min(path.length - 1, Math.max(0, t / 2)), a = path[Math.floor(i)], b = path[Math.ceil(i)]
    return bodyPoint(fight, a.map((v, k) => v + (b[k] - v) * (i % 1)))
}

const yawTo = (from, toward) => Math.atan2(from.x - toward.x, toward.z - from.z) * 180 / Math.PI
const wrap = angle => ((angle + 180) % 360 + 360) % 360 - 180
function setYaw(fight, yaw) {
    fight.dir = { x: -Math.sin(yaw * Math.PI / 180), y: 0, z: Math.cos(yaw * Math.PI / 180) }
    fight.boss.setRotation({ x: 0, y: yaw })
}
/** Vira para o alvo, até step graus por tick: um corpo deste tamanho não gira de uma vez */
function aimAt(fight, step = 9) {
    const { boss, target } = fight, yaw = boss.getRotation().y
    if (!target.isValid() || flatDist(boss.location, target.location) < 1) return
    setYaw(fight, yaw + Math.max(-step, Math.min(step, wrap(yawTo(boss.location, target.location) - yaw))))
}
/** Caído ou atordoado, ele fica travado onde está: o jogo para de andar com ele e de virá-lo para o alvo, e nada o tira do lugar */
function lock(fight, locked) {
    const { boss } = fight
    if (!!fight.lock !== locked) boss.triggerEvent(locked ? "fox:parar" : "fox:acordar")
    fight.lock = locked ? { x: boss.location.x, z: boss.location.z, yaw: boss.getRotation().y } : undefined
}
function stayLocked({ boss, lock: { x, z, yaw } }) {
    const { location: here } = boss
    if (Math.hypot(here.x - x, here.z - z) > 0.05) boss.teleport({ x, y: here.y, z }, { rotation: { x: 0, y: yaw } })
    boss.setRotation({ x: 0, y: yaw })
}
/** Ângulo do alvo em relação à frente dele: positivo é o lado esquerdo dele */
const sideOf = ({ boss, target }) => -wrap(yawTo(boss.location, target.location) - boss.getRotation().y)

//-----------------EFEITOS COM DANO------------------------//
// Golpe de mão: acerta quem está no caminho dela neste tick. inner: de onde o braço começa a contar (0 = no corpo dele, 1 = só a mão)
function swing(fight, t, part, { damage, width, inner, knockback, lift }) {
    const { boss, attack } = fight, dim = boss.dimension, base = boss.location, before = limb(fight, attack, part, t - 1), hand = limb(fight, attack, part, t)
    const sweep = flatDirection(before, hand)
    effect(dim, "fox:sk_traco", hand, { tam: 1.8 })
    effect(dim, "fox:sk_traco", addVec(before, addVec(hand, before, -1), 0.5), { tam: 1.5 })
    if (hand.y - base.y < 4) effect(dim, "fox:sk_nuvem", { ...hand, y: base.y + 0.5 }, { tam: 1.3 })
    for (const target of victims(boss, base, 36)) {
        if (fight.struck.has(target.id) || target.location.y > hand.y + 7 || target.location.y < base.y - 6) continue
        const reached = [0.25, 0.5, 0.75, 1].some(k => {
            const tip = addVec(before, addVec(hand, before, -1), k), root = addVec(base, addVec(tip, base, -1), inner), arm = addVec(tip, root, -1)
            const size = arm.x * arm.x + arm.z * arm.z, to = addVec(target.location, root, -1)
            const along = size && Math.max(0, Math.min(1, (to.x * arm.x + to.z * arm.z) / size))
            return flatDist(target.location, addVec(root, arm, along)) <= width
        })
        if (!reached) continue
        fight.struck.add(target.id)
        const out = flatDirection(base, target.location)
        hurt(boss, target, damage, flatDirection({ x: 0, y: 0, z: 0 }, addVec(out, sweep)), knockback, lift, true)
    }
}

// Onda que corre pelo chão: quem estiver no ar quando ela passa escapa
function shockwave(boss, center, damage, reach = 24) {
    const dim = boss.dimension
    const perTick = 0.8
    const hitTargets = new Set()
    effect(dim, "fox:sk_onda", addVec(center, { x: 0, y: 0.3, z: 0 }), { vel: perTick * 20, vida: reach / perTick / 20 })
    repeatEvery(reach / perTick, t => {
        const radius = t * perTick
        if (t % 3 === 0) {
            for (let i = 0; i < 12; i++) {
                const a = i * Math.PI / 6 + t
                effect(dim, "fox:sk_nuvem", addVec(center, { x: Math.cos(a) * radius, y: 0.3, z: Math.sin(a) * radius }), { tam: 0.8 })
            }
        }
        for (const target of victims(boss, center, radius + 4)) {
            const d = flatDist(target.location, center)
            if (hitTargets.has(target.id) || d > radius + 0.6 || d < radius - 1.4) continue
            if (!target.isOnGround || Math.abs(target.location.y - center.y) > 3) continue
            hitTargets.add(target.id)
            hurt(boss, target, damage, flatDirection(center, target.location), 1.5, 0.7)
        }
    })
}

// Direção da boca até onde o alvo vai estar quando o tiro chegar
function predictAim(fight, mouth, speed) {
    const { target, boss, dir } = fight
    if (!target.isValid()) return direction(mouth, addVec(boss.location, dir, 25))
    const ticks = Math.hypot(flatDist(mouth, target.location), mouth.y - target.location.y) / speed
    const v = target.getVelocity()
    return direction(mouth, addVec(target.location, { x: v.x, y: 0, z: v.z }, ticks * 0.7))
}

// Um tick do sopro: a frente do vento avança dentro de um cone que sai da boca, e cada um é atingido uma vez
function blow(fight, t) {
    const { boss, target, dir } = fight, dim = boss.dimension, mouth = limb(fight, "sopro", "mouth", t)
    const front = Math.min(GUST.reach, (t - GUST.start + 1) * GUST.pace), widthAt = far => 3.5 + far * 0.3
    // a altura do alvo inclina o sopro; o lado acompanha o corpo
    const drop = target.isValid() ? (target.location.y + 1 - mouth.y) / Math.max(6, flatDist(mouth, target.location)) : -0.2
    const wind = direction({ x: 0, y: 0, z: 0 }, { x: dir.x, y: Math.max(-0.9, Math.min(0.5, drop)), z: dir.z }), side = { x: -dir.z, y: 0, z: dir.x }
    const flow = { dx: wind.x, dy: wind.y, dz: wind.z }
    for (let i = 0; i < 4; i++) {
        const far = i ? pickRandom(2, front) : front, wide = widthAt(far) * 0.7
        const p = addVec(addVec(addVec(mouth, wind, far), side, pickRandom(-wide, wide)), { x: 0, y: 1, z: 0 }, pickRandom(-wide, wide) * 0.5)
        effect(dim, "fox:ve_lufada", p, { tam: 1.4 + far / 26, ...flow })
    }
    const ring = (t - GUST.start) * 3 % 24 // anéis que saem da boca um atrás do outro
    if (ring < front) effect(dim, "fox:ve_anel", addVec(mouth, wind, ring + 2), { tam: 1.4 + ring / 12, ...flow })
    if (t % 2 === 0) { // a areia do chão vai junto
        const far = pickRandom(front * 0.4, front), wide = widthAt(far) * 0.6, p = groundBelow(dim, addVec(addVec(mouth, wind, far), side, pickRandom(-wide, wide)))
        effect(dim, "fox:ar_espuma", { ...p, y: p.y + 0.5 }, { tam: 2.6, dx: dir.x * 18, dy: 2, dz: dir.z * 18 })
        effect(dim, "fox:ar_espuma_graos", { ...p, y: p.y + 0.4 }, { tam: 2.4, dx: dir.x * 22, dy: 5, dz: dir.z * 22 })
        effect(dim, "fox:te_poeira", { ...p, y: p.y + 0.3 }, { tam: 2 })
    }
    if (t % 4 === 0) sound(dim, "mob.enderdragon.flap", mouth, 5, 0.5)
    for (const victim of victims(boss, mouth, front + 6)) {
        if (fight.struck.has(victim.id)) continue
        const to = addVec(addVec(victim.location, { x: 0, y: 1, z: 0 }), mouth, -1), along = to.x * wind.x + to.y * wind.y + to.z * wind.z
        if (along < -2 || along > front || Math.hypot(...["x", "y", "z"].map(k => to[k] - wind[k] * along)) > widthAt(along)) continue
        if (waveAt(dim, victim.location, boss.id)) continue // a onda de areia de um jogador segura o vento
        fight.struck.add(victim.id)
        hurt(boss, victim, GUST.damage, dir, GUST.knockback, 0.9)
    }
}

// A esfera na boca dele. Ao disparar, é ela mesma que sai voando
function chargeBall(fight, pos, radius) {
    fight.ball ??= createBall(fight.boss.dimension)
    fight.ball.show(pos, radius)
}
function dropBall(fight) {
    fight.ball?.remove()
    fight.ball = undefined
}

function releaseBijuudama(fight, mouth) {
    const { boss } = fight, dim = boss.dimension, speed = 1.6, size = BIJUUDAMA.size
    const dir = predictAim(fight, mouth, speed)
    const ball = fight.ball ?? createBall(dim)
    fight.ball = undefined
    effect(dim, "fox:bj_anel", mouth, { tam: size * 1.5 })
    sound(dim, "mob.wither.shoot", mouth, 6, 0.4)
    sound(dim, "mob.warden.sonic_boom", mouth, 5, 0.5)
    shakeCamera(boss, 2, 0.6)
    projectileJutsu(boss, mouth, dir, {
        speed, radius: 3,
        onAbsorb: () => ball.remove(),
        onFly(p, t) {
            ball.show(p, size)
            if (t % 3 === 0) effect(dim, "fox:bj_sugar", p, { tam: size * 0.7 })
        },
        onHit(p, hits) {
            ball.remove()
            for (const target of hits) hurt(boss, target, BIJUUDAMA.damage, flatDirection(p, target.location), 6, 1)
            bijuudamaExplosion(boss, p, BIJUUDAMA.radius, BIJUUDAMA.blast, { even: true, spared: hits })
        },
    })
}

// A onda corre sozinha depois de solta: ele já pode começar outro golpe
function releaseWave(boss) {
    const pushed = new Set(), start = groundBelow(boss.dimension, boss.location)
    const wave = sandRing(boss.dimension, start, {
        owner: boss, radius: RING.radius, speed: RING.speed, from: 6,
        onFront(reach) {
            for (const target of victims(boss, start, reach + 1)) {
                if (pushed.has(target.id)) continue
                pushed.add(target.id)
                hurt(boss, target, RING.damage, flatDirection(start, target.location), RING.knockback, 0.8)
            }
        },
    })
    repeatEvery(200, () => {
        if (boss.isValid()) return wave.next().done
        wave.return()
        return true
    })
}

//-----------------ATAQUES------------------------//
// passo(luta, t) roda a cada tick; o ataque termina na duração ou se devolver true.
// peso(d, luta, lado) é a chance de ser escolhido conforme a distância do alvo e o ângulo dele (positivo = esquerda dele).
// chainAt: tick em que o golpe já acertou e pode emendar no próximo (ver COMBOS)
const onSide = (side, left) => left ? side > 12 : side < -12

// attack1 e attack2: ele leva um braço para trás e desce a mão na frente
const claw = left => ({
    lifetime: 40, chainAt: 27,
    weight: (d, fight, side) => d < 27 ? (onSide(side, left) ? 4 : 2) : 0,
    step(fight, t) {
        const { boss } = fight, dim = boss.dimension, part = left ? "left" : "right"
        if (t < 15) aimAt(fight)
        if (t === 5) sound(dim, "mob.ravager.roar", boss.location, 3, 0.8)
        if (t === 17) sound(dim, "item.trident.riptide_3", boss.location, 3, 0.6)
        if (t >= 18 && t <= 22) swing(fight, t, part, { damage: DAMAGE.claw, width: 5, inner: 0.35, knockback: 3, lift: 0.5 })
        if (t !== 20) return
        const hand = { ...limb(fight, fight.attack, part, t), y: boss.location.y + 0.5 }
        effect(dim, "fox:sk_areia", hand, { tam: 1.6 })
        effect(dim, "fox:sk_nuvem", hand, { tam: 2.4 })
        sound(dim, "random.explode", hand, 2.5, 0.9)
        shakeCamera(boss, 1, 0.4)
    },
})

// leftSideSlash e rightSideSlash: a mão varre rente ao chão, da frente até as costas daquele lado
const slash = left => ({
    lifetime: 58, chainAt: 42,
    weight(d, fight, side) {
        if (d > 24) return 0
        const crowd = victims(fight.boss, fight.boss.location, 20).length > 1 ? 2 : 0
        return (onSide(side, left) ? 4 : 1) + (Math.abs(side) > 60 && onSide(side, left) ? 6 : 0) + crowd
    },
    step(fight, t) {
        const { boss } = fight, dim = boss.dimension, part = left ? "left" : "right"
        if (t < 10) aimAt(fight, 5)
        if (t === 4) sound(dim, "mob.ravager.stun", boss.location, 3, 0.7)
        if (t === 14) {
            sound(dim, "item.trident.riptide_2", boss.location, 3, 0.5)
            shakeCamera(boss, 1, 0.7)
        }
        if (t < 15 || t > 32) return
        swing(fight, t, part, { damage: DAMAGE.slash, width: 4.5, inner: 0, knockback: 4, lift: 0.6 })
        if (t % 3 === 0) sound(dim, "dig.sand", limb(fight, fight.attack, part, t), 3, 0.5)
    },
})

const ATTACKS = {
    garra_esq: claw(true),
    garra_dir: claw(false),
    varrida_esq: slash(true),
    varrida_dir: slash(false),

    // groundSmash: as duas mãos no chão, com uma onda de choque (pule para escapar)
    esmagar: {
        lifetime: 50, chainAt: 36,
        weight: d => d < 27 ? 3 : d < 34 ? 1 : 0,
        step(fight, t) {
            const { boss } = fight, dim = boss.dimension
            if (t < 12) aimAt(fight)
            const hands = { ...bodyPoint(fight, [19.3, 0, 0]), y: boss.location.y }
            if (t === 2) sound(dim, "mob.ravager.roar", boss.location, 4, 0.6)
            if (t === 11) effect(dim, "fox:sk_aviso", addVec(hands, { x: 0, y: 0.2, z: 0 }), { raio: 6, vida: 0.25 })
            if (t === 14 || t === 15) for (const part of ["left", "right"]) effect(dim, "fox:sk_traco", limb(fight, "esmagar", part, t), { tam: 2 })
            if (t !== 16) return
            shakeCamera(boss, 1.8, 0.7)
            explosion(boss, addVec(hands, { x: 0, y: 1, z: 0 }), 7, DAMAGE.stomp)
            shockwave(boss, hands, DAMAGE.stomp * 0.6)
        },
    },

    // Daitoppa: puxa o ar (e quem está na frente) e varre tudo com um sopro
    sopro: {
        lifetime: 66,
        weight: (d, fight) => mc.system.currentTick < fight.gustReadyAt ? 0 : d > 27 ? 6 : d > 16 ? 2.5 : 1,
        step(fight, t) {
            const { boss } = fight, dim = boss.dimension
            if (t < GUST.end) aimAt(fight, t < GUST.start ? 9 : 2)
            if (t >= GUST.start) {
                if (t === GUST.start) {
                    sound(dim, "mob.breeze.shoot", boss.location, 6, 0.4)
                    sound(dim, "item.trident.riptide_2", boss.location, 5, 0.5)
                    shakeCamera(boss, 1.4, 1)
                }
                if (t <= GUST.end) blow(fight, t)
                return
            }
            const mouth = limb(fight, "sopro", "mouth", t)
            if (t === 0) {
                fight.gustReadyAt = mc.system.currentTick + GUST.cooldown
                sound(dim, "mob.breeze.inhale", mouth, 5, 0.4)
            }
            if (t % 3 === 0) effect(dim, "fox:ve_sugar", mouth, { tam: 4.5 })
            if (t % 6 !== 3) return
            for (const target of victims(boss, boss.location, 30)) {
                const toward = flatDirection(target.location, boss.location)
                if (toward.x * fight.dir.x + toward.z * fight.dir.z < -0.3 && !isShielded(target)) try { target.applyKnockback(toward.x, toward.z, 0.7, 0.1) } catch { }
            }
        },
    },

    // Junta a areia no corpo e abre os braços: uma onda para todos os lados, que repele quem está perto e os jutsus que vinham nele
    onda: {
        lifetime: 46, chainAt: 42,
        weight(d, fight) {
            if (mc.system.currentTick < fight.waveReadyAt || d > RING.radius + 4) return 0
            return (d < 22 ? 4 : 2) + (victims(fight.boss, fight.boss.location, 20).length > 1 ? 2 : 0)
        },
        step(fight, t) {
            const { boss } = fight
            if (t < 12) aimAt(fight)
            if (t === 0) {
                fight.waveReadyAt = mc.system.currentTick + RING.cooldown
                sound(boss.dimension, "mob.warden.sonic_charge", boss.location, 5, 0.6)
            }
            if (t < RING.start) return gatherSand(boss.dimension, boss.location, 9, t)
            if (t !== RING.start) return
            sound(boss.dimension, "mob.warden.angry", boss.location, 5, 0.6)
            shakeCamera(boss, 2.2, 0.9)
            releaseWave(boss)
        },
    },

    // Fase 3: carrega uma bijudama enorme. Dano suficiente faz ela explodir na boca dele
    bijudama: {
        lifetime: 111,
        weight: (d, fight) => fight.phase === 3 && mc.system.currentTick >= fight.bijuudamaReadyAt ? 12 : 0,
        step(fight, t) {
            const { boss } = fight
            const dim = boss.dimension
            aimAt(fight)
            const size = 0.4 + Math.min(1, t / (BIJUUDAMA.charge - 10)) * (BIJUUDAMA.size - 0.4), mouth = addVec(limb(fight, "bijudama", "mouth", t), fight.dir, size * 0.8)
            if (t === 0) {
                fight.damageTaken = 0
                fight.bijuudamaReadyAt = mc.system.currentTick + BIJUUDAMA.cooldown
                notify(boss, "§5BIJUUDAMA! §c", text("boss.interrupt"))
                sound(dim, "mob.warden.sonic_charge", mouth, 5, 0.5)
            }
            if (t < BIJUUDAMA.charge) {
                if (fight.damageTaken >= INTERRUPT.damage) {
                    dropBall(fight)
                    bijuudamaExplosion(boss, mouth, 7, 0)
                    const health = boss.getComponent("minecraft:health")
                    health.setCurrentValue(Math.max(1, health.currentValue - BACKFIRE_DAMAGE))
                    notify(boss, "§a", text("boss.backfire"))
                    fight.nextOne = "atordoado"
                    return true
                }
                chargeBall(fight, mouth, size)
                if (t % 3 === 0) effect(dim, "fox:bj_sugar", mouth, { tam: 1.5 + t / 26 })
                if (t % 20 === 10) effect(dim, "fox:bj_anel", mouth, { tam: size * 1.4 })
                if (t % 30 === 15) sound(dim, "respawn_anchor.charge", mouth, 5, 0.4 + t / 150)
                if (t % 10 === 0) shakeCamera(boss, (0.2 + t / 90).toFixed(1), 0.6)
                return
            }
            if (t === BIJUUDAMA.charge) releaseBijuudama(fight, mouth)
        },
    },

    // Os dois abaixo não são sorteados: vêm da troca de fase e da interrupção
    rugido: {
        lifetime: 60,
        step(fight, t) {
            const { boss } = fight
            if (t === 16) {
                sound(boss.dimension, "mob.enderdragon.growl", boss.location, 5, 0.6)
                notify(boss, fight.phase === 3 ? "§4" : "§6", text(fight.phase === 3 ? "boss.phase3" : "boss.phase2"))
                shakeCamera(boss, 2, 1.8)
            }
            if (t < 18 || t > 50) return // a cabeça está erguida
            if (t % 5 === 0) {
                effect(boss.dimension, "fox:sk_onda", addVec(boss.location, { x: 0, y: 1 + (t % 3) * 3, z: 0 }), { vel: 30, vida: 0.9 })
                effect(boss.dimension, "fox:sk_aura", boss.location, { tam: 2 })
            }
            if (t % 10 !== 0) return
            for (const target of victims(boss, boss.location, 22)) {
                hurt(boss, target, DAMAGE.roar, flatDirection(boss.location, target.location), 2.5, 0.3, true)
            }
        },
    },
    atordoado: {
        lifetime: 80,
        step(fight, t) {
            const { boss } = fight
            if (t === 0) sound(boss.dimension, "mob.ravager.stun", boss.location, 4, 0.5)
            if (t % 10 === 0) effect(boss.dimension, "fox:sk_nuvem", limb(fight, "atordoado", "mouth", t), { tam: 1 })
        },
    },
    // Depois de exausto, antes do rugido
    levantar: {
        lifetime: 40,
        step(fight, t) {
            if (t % 8 === 0) effect(fight.boss.dimension, "fox:ar_poeira", lyingPoint(fight, Math.random()), { tam: 5 })
        },
    },
}

//-----------------CONTROLE DA LUTA------------------------//
function currentPhase(boss) {
    const health = boss.getComponent("minecraft:health")
    const p = health.currentValue / health.effectiveMax
    return p <= 0.3 ? 3 : p <= 0.5 ? 2 : 1
}

// Golpes que combinam: o primeiro abre caminho para o segundo
const COMBOS = {
    garra_esq: ["garra_dir", "esmagar", "varrida_dir"],
    garra_dir: ["garra_esq", "esmagar", "varrida_esq"],
    varrida_esq: ["varrida_dir", "garra_dir"],
    varrida_dir: ["varrida_esq", "garra_esq"],
    esmagar: ["garra_esq", "garra_dir", "onda"],
    onda: ["sopro"], // sopra em quem ela jogou longe
}

function setSpeed(boss, value) {
    boss.getComponent("minecraft:movement")?.setCurrentValue(isHeld(boss) || isStunned(boss) ? 0 : value) // preso por um jutsu, ele não anda
}

function findTarget(boss) {
    const [player] = boss.dimension.getPlayers({
        location: boss.location, maxDistance: FIGHT_RANGE, closest: 1,
        excludeGameModes: [mc.GameMode.creative, mc.GameMode.spectator],
    })
    return player ?? (boss.target?.isValid() ? boss.target : undefined)
}

function begin(fight, name) {
    fight.attack = name
    fight.t = 0
    fight.nextOne = undefined
    fight.struck.clear()
    setSpeed(fight.boss, 0)
    setYaw(fight, fight.boss.getRotation().y)
    lock(fight, name === "atordoado" || name === "levantar")
    fight.boss.setProperty("fox:ataque", name)
}

/** O próximo golpe da sequência, se ele for emendar */
function chain(fight) {
    const combo = COMBOS[fight.attack], { chainChance, links } = PHASES[fight.phase]
    if (!combo || fight.links >= links || Math.random() >= chainChance || !fight.target?.isValid()) return
    const d = flatDist(fight.boss.location, fight.target.location), side = sideOf(fight)
    const options = combo.filter(name => ATTACKS[name].weight(d, fight, side) > 0)
    return options[Math.floor(Math.random() * options.length)]
}

function finishAttack(fight) {
    const { boss, attack, phase, nextOne } = fight
    fight.latest = attack
    fight.attack = undefined
    fight.links = 0 // depois de uma sequência sobra tempo para o jogador revidar
    dropBall(fight) // se sobrou uma que não foi disparada
    setSpeed(boss, PHASES[phase].speed)
    fight.wait = PHASES[phase].wait
    if (nextOne) return begin(fight, nextOne)
    lock(fight, false)
    boss.setProperty("fox:ataque", "none")
}

function chooseAttack(fight) {
    const d = flatDist(fight.boss.location, fight.target.location), side = sideOf(fight)
    const options = []
    let total = 0
    for (const name in ATTACKS) {
        let weight = ATTACKS[name].weight?.(d, fight, side) ?? 0
        if (name === fight.latest) weight *= 0.25 // evita repetir
        if (weight > 0) options.push([name, total += weight])
    }
    const luck = Math.random() * total
    return options.find(([, limit]) => luck < limit)?.[0]
}

// Entre os ataques, corre se o alvo estiver longe, e para de avançar quando os braços já alcançam
function chase(fight) {
    const { boss, target, phase } = fight, here = target?.isValid() && target.dimension.id === boss.dimension.id
    const d = here ? flatDist(boss.location, target.location) : NEAR + 1
    if (d < NEAR) {
        setSpeed(boss, 0)
        aimAt(fight, 4)
    } else if (mc.system.currentTick % 10 === 0) setSpeed(boss, PHASES[phase].speed * (d > FAR ? 1.6 : 1))
}

//-----------------EXAUSTO------------------------//
// Só enquanto o mundo aceita mais um jinchuuriki dele; depois disso, ele morre como qualquer chefe
const canCollapse = () => EXHAUSTION.enabled > 0 && hasRoom()
const healthPart = boss => {
    const health = boss.getComponent("minecraft:health")
    return health.currentValue / health.effectiveMax * 100
}

/** Um ponto do corpo caído, da cintura (part 0) até a cabeça (part 1) */
const lyingPoint = (fight, part, height = 2) => bodyPoint(fight, [part * 30, pickRandom(-5, 5), height])

function fallDown(fight, state) {
    const { boss } = fight
    if (fight.attack) {
        fight.nextOne = undefined
        finishAttack(fight)
    }
    fight.fallen = 0
    setYaw(fight, boss.getRotation().y)
    lock(fight, true)
    boss.setProperty("fox:ataque", state)
    setSpeed(boss, 0)
    sound(boss.dimension, "mob.ravager.stun", boss.location, 5, 0.45)
}
/** Chamado a cada tick da queda: parado no chão, ele passa a repetir a pose caída, antes de a animação da queda acabar */
function lieDown(fight) {
    if (++fight.fallen === FALL.still) fight.boss.setProperty("fox:ataque", "caido")
}
/** O corpo bate no chão */
function landing(fight) {
    const { boss } = fight, dim = boss.dimension, chest = bodyPoint(fight, [15, 0, 0.3])
    shakeCamera(boss, 1.8, 1)
    sound(dim, "mob.warden.dig", chest, 4, 0.6)
    sound(dim, "random.explode", chest, 3, 0.6)
    for (const [name, tam] of [["ar_onda", 15], ["ar_anel", 15], ["ar_coroa", 8], ["ar_torroes", 6], ["ar_poeira", 9]]) effect(dim, "fox:" + name, chest, { tam })
}

function collapse(fight) {
    fallDown(fight, "exausto")
    fight.exhausted = 0
    fight.boss.setProperty("fox:exausto", EXHAUSTION.vulnerable < 1)
    notify(fight.boss, "§6", text("shukaku.exhausted"))
}

// O golpe final: ele cai pela frente, a areia toma o corpo e só então ele morre de verdade
function startDying(fight) {
    fallDown(fight, "morrendo")
    fight.dying = 0
    fight.boss.setProperty("fox:exausto", true) // nada mais o fere
    fight.boss.getComponent("minecraft:health").setCurrentValue(1)
    sound(fight.boss.dimension, "mob.enderdragon.death", fight.boss.location, 5, 0.8)
}
function die(fight) {
    const { boss } = fight, dim = boss.dimension, t = fight.dying++
    setSpeed(boss, 0)
    lieDown(fight)
    if (t === FALL.land) landing(fight)
    if (t > FALL.land && t % 4 === 0) {
        effect(dim, "fox:ar_cortina", lyingPoint(fight, Math.random(), pickRandom(4, 9)), { tam: 3 })
        effect(dim, "fox:ar_rastro", lyingPoint(fight, Math.random(), pickRandom(3, 8)), { tam: 2.5 })
    }
    if (t === FALL.end) { // vira areia: some por trás da nuvem
        for (let i = 0; i <= 6; i++) {
            const p = lyingPoint(fight, i / 6, 3)
            effect(dim, "fox:sk_areia", p, { tam: 2.5 })
            effect(dim, "fox:sk_nuvem", p, { tam: 3.5 })
        }
        sound(dim, "dig.sand", boss.location, 5, 0.4)
        shakeCamera(boss, 1.5, 1)
    }
    if (t === FALL.end + 4) boss.setProperty("fox:ataque", "morto")
    if (t >= FALL.end + 7) boss.kill()
}

function getUp(fight) {
    const { boss } = fight, health = boss.getComponent("minecraft:health")
    fight.exhausted = undefined
    boss.setProperty("fox:exausto", false)
    boss.setProperty("fox:selo", 0)
    health.setCurrentValue(Math.max(health.currentValue, health.effectiveMax * EXHAUSTION.recover / 100))
    fight.phase = currentPhase(boss)
    fight.target = findTarget(boss) ?? boss
    notify(boss, "§c", text("shukaku.got_up"))
    begin(fight, "levantar")
    fight.nextOne = "rugido"
}

// Areia escorrendo do corpo cansado. O tempo para enquanto alguém o está selando
function rest(fight) {
    const { boss } = fight, dim = boss.dimension, t = fight.exhausted
    setSpeed(boss, 0)
    lieDown(fight)
    if (mc.system.currentTick - (fight.sealedAt ?? -10) <= 2) return
    if (t === FALL.land) landing(fight)
    if (t > FALL.land && t % 6 === 0) {
        effect(dim, "fox:ar_cortina", lyingPoint(fight, Math.random(), pickRandom(4, 9)), { tam: 3 })
        effect(dim, "fox:ar_rastro", lyingPoint(fight, Math.random(), pickRandom(3, 8)), { tam: 2.5 })
    }
    if (t > FALL.land && t % 30 === 0) effect(dim, "fox:ar_poeira", lyingPoint(fight, 0.5, 0.3), { tam: 8 })
    if (t % 60 === 50) sound(dim, "mob.ravager.stun", boss.location, 3, 0.4)
    if (++fight.exhausted >= EXHAUSTION.ticks) getUp(fight)
}

/** O Shukaku exausto mais perto do ponto, ou undefined */
export const exhaustedNear = (dim, pos, reach) => [...fights.values()]
    .filter(fight => fight.exhausted !== undefined && fight.boss.isValid() && fight.boss.dimension.id === dim.id && flatDist(fight.boss.location, pos) <= reach)
    .sort((a, b) => flatDist(a.boss.location, pos) - flatDist(b.boss.location, pos))[0]?.boss
/** Um ponto do corpo dele caído, que encolhe com left (1 a 0) e gira cada vez mais */
export function lyingSpot(boss, left) {
    const fight = fights.get(boss.id), a = Math.atan2(fight?.dir.z ?? 1, fight?.dir.x ?? 0) + (Math.random() - 0.5) * (0.5 + (1 - left) * 6), r = Math.random() * 30 * left
    return addVec(boss.location, { x: Math.cos(a) * r, y: (1 + Math.random() * 9) * left, z: Math.sin(a) * r })
}
/** part (0 a 1): quanto dele já virou areia. Chamado a cada tick do selamento */
export function dissolve(boss, part) {
    const fight = fights.get(boss.id)
    if (!fight || !boss.isValid()) return
    fight.sealedAt = mc.system.currentTick
    boss.setProperty("fox:selo", part)
}
/** Selado: some sem morrer */
export function takeAway(boss) {
    const fight = fights.get(boss.id)
    if (fight) dropBall(fight)
    fights.delete(boss.id)
    if (boss.isValid()) boss.remove()
}

// Enviado pelo damage_sensor do entities/shukaku/shukaku_boss.json, que barra o golpe que o mataria
mc.system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    if (id !== "fox:shukaku_golpe_final" || !sourceEntity?.isValid()) return
    register(sourceEntity) // se ele acabou de aparecer, ainda não está na lista
    const fight = fights.get(sourceEntity.id)
    if (fight.exhausted !== undefined || fight.dying !== undefined) return
    if (canCollapse()) collapse(fight)
    else startDying(fight)
})

function update(fight) {
    const { boss } = fight
    if (fight.lock) stayLocked(fight)
    if (fight.dying !== undefined) return die(fight)
    if (fight.exhausted !== undefined) return rest(fight)
    if (mc.system.currentTick % 10 === 0 && boss.getProperty("fox:selavel") !== canCollapse()) boss.setProperty("fox:selavel", canCollapse())
    if (canCollapse() && healthPart(boss) <= EXHAUSTION.below) return collapse(fight)
    if (isHeld(boss)) setSpeed(boss, 0) // continua atacando quem estiver perto
    if (isStunned(boss)) {
        fight.nextOne = undefined
        if (fight.attack) finishAttack(fight)
        return setSpeed(boss, 0)
    }
    const phase = currentPhase(boss)
    if (phase > fight.phase) {
        fight.phase = phase
        fight.target = findTarget(boss) ?? fight.target ?? boss
        dropBall(fight)
        begin(fight, "rugido")
    }
    if (fight.phase > 1 && mc.system.currentTick % 12 === 0) effect(boss.dimension, "fox:sk_aura", boss.location, { tam: fight.phase - 0.8 })

    if (fight.attack) {
        const attack = ATTACKS[fight.attack]
        const finished = attack.step(fight, fight.t) === true
        const next = !finished && fight.t === attack.chainAt && chain(fight)
        if (next) {
            const links = fight.links + 1
            fight.latest = fight.attack
            begin(fight, next)
            fight.links = links
            return
        }
        if (finished || ++fight.t >= attack.lifetime) finishAttack(fight)
        return
    }
    if (--fight.wait > 0) return chase(fight)
    fight.target = findTarget(boss)
    if (!fight.target) {
        fight.wait = 20
        return
    }
    const name = chooseAttack(fight)
    if (name) begin(fight, name)
    else chase(fight) // longe, e com tudo recarregando: corre até o alvo
}

//-----------------NÉVOA DE AREIA (FASE FINAL)------------------------//
const FOG = "fox_shukaku"
const inFog = new Set() // ids dos jogadores com a névoa ligada

function removeFog(player) {
    inFog.delete(player.id)
    try { player.runCommand(`fog @s remove ${FOG}`) } catch { }
}

function updateFog() {
    const bosses = [...fights.values()].filter(l => l.phase === 3 && l.boss.isValid()).map(l => l.boss)
    for (const player of mc.world.getAllPlayers()) {
        const inside = bosses.some(b => b.dimension.id === player.dimension.id && flatDist(b.location, player.location) <= FOG_RADIUS)
        if (inside) {
            if (!inFog.has(player.id)) {
                inFog.add(player.id)
                try { player.runCommand(`fog @s push fox:nevoa_areia ${FOG}`) } catch { }
            }
            const eyes = addVec(player.location, { x: 0, y: 2, z: 0 })
            effect(player.dimension, "fox:sk_tempestade", eyes)
            effect(player.dimension, "fox:sk_poeirao", eyes)
            if (mc.system.currentTick % 40 === 0) sound(player.dimension, "mob.breeze.idle_ground", eyes, 1, 0.5)
        } else if (inFog.has(player.id)) removeFog(player)
    }
}

mc.system.runInterval(updateFog, 5)
// a névoa fica salva no jogador: quem saiu no meio da luta entra sem ela
mc.world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => { if (initialSpawn) removeFog(player) })
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => inFog.delete(playerId))

function register(boss) {
    if (fights.has(boss.id)) return
    const phase = currentPhase(boss)
    fights.set(boss.id, {
        boss, phase, dir: { x: 0, y: 0, z: 1 }, t: 0, wait: 40, bijuudamaReadyAt: 0, gustReadyAt: 0, waveReadyAt: 0, fallen: 0, links: 0, struck: new Set(), damageTaken: 0,
        target: undefined, attack: undefined, latest: undefined, nextOne: undefined,
    })
    // se o mundo fechou no meio de um ataque, volta ao normal
    boss.triggerEvent("fox:acordar")
    boss.setProperty("fox:ataque", "none")
    boss.setProperty("fox:exausto", false)
    boss.setProperty("fox:selo", 0)
    boss.setProperty("fox:selavel", canCollapse())
    setSpeed(boss, PHASES[phase].speed)
}

mc.system.runInterval(() => {
    if (mc.system.currentTick % 40 === 0) {
        const dimensions = new Set(mc.world.getAllPlayers().map(p => p.dimension))
        for (const dim of dimensions) for (const boss of dim.getEntities({ type: TYPE })) register(boss)
    }
    for (const [id, fight] of fights) {
        if (!fight.boss.isValid()) {
            dropBall(fight)
            fights.delete(id)
            continue
        }
        try {
            update(fight)
        } catch (error) {
            console.error(`[shukaku] error in ${fight.attack}: ${error}`)
            dropBall(fight)
            fights.delete(id) // é registrado de novo em até 2 segundos
        }
    }
})

mc.world.afterEvents.entityHurt.subscribe(({ hurtEntity, damage }) => {
    const fight = fights.get(hurtEntity.id)
    if (fight) fight.damageTaken += damage
}, { entityTypes: [TYPE] })

mc.world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    const fight = fights.get(deadEntity.id)
    if (fight) dropBall(fight)
    fights.delete(deadEntity.id)
    if (!deadEntity.isValid()) return
    const { dimension: dim, location: pos } = deadEntity
    if (fight?.dying !== undefined) return // já caiu e virou areia
    shakeCamera(deadEntity, 3, 2)
    sound(dim, "mob.enderdragon.death", pos, 5, 0.8)
    repeatEvery(30, t => {
        if (t % 5 !== 0) return
        const p = addVec(pos, { x: pickRandom(-6, 6), y: pickRandom(1, 20), z: pickRandom(-6, 6) })
        effect(dim, "fox:sk_areia", p, { tam: 2.5 })
        effect(dim, "fox:sk_nuvem", p, { tam: 3 })
    })
}, { entityTypes: [TYPE] })
