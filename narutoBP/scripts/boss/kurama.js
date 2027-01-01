import * as mc from "@minecraft/server"
import { addVec, bijuudamaExplosion, direction, effect, flatDirection, flatDist, hurt, notify, pickRandom, projectileJutsu, repeatEvery, shakeCamera, sound, victims } from "./common.js"
import { createBall } from "../jutsus/bijuudamaBall.js"
import { KURAMA } from "../ninja/jinchuuriki.js"
import { tune } from "../ninja/loadBalance.js"
import { isHeld, isStunned } from "../ninja/strength.js"
import { t as text } from "../ninja/text.js"

// Luta contra a Kurama. Igual à do Shukaku (shukaku.js) no jeito de funcionar: o JSON da entidade só cuida de andar e
// escolher alvo, e a propriedade "fox:ataque" diz ao resource pack o que animar.
// Exausta, ela pode ser presa pelas correntes do Kongou Fuusa (chainSealing.js), que usa as funções do fim do arquivo.

//-----------------CONFIGURAÇÃO------------------------//
const TYPE = "fox:kurama"
const DAMAGE = { claw: 20, stomp: 20, tails: 24, bijuudama: 50, barrage: 24 }
const RULES = { attacksFirst: 1, interrupt: 40, backfire: 60 }
tune(["kurama_boss"], {
    attacks_first: [RULES, "attacksFirst", { max: 1, integer: true }],
    claw_damage: [DAMAGE, "claw"], stomp_damage: [DAMAGE, "stomp"], tails_damage: [DAMAGE, "tails"],
    bijuudama_damage: [DAMAGE, "bijuudama"], bijuudama_barrage_damage: [DAMAGE, "barrage"],
    damage_to_interrupt_bijuudama: [RULES, "interrupt", { min: 1 }], damage_she_takes_when_interrupted: [RULES, "backfire"],
})
// wait: ticks entre ataques. chainChance: chance de um golpe puxar outro (ver COMBOS)
const PHASES = {
    1: { speed: 0.34, wait: 36, chainChance: 0.2 },
    2: { speed: 0.42, wait: 24, chainChance: 0.45 }, // abaixo de 60% de vida
    3: { speed: 0.48, wait: 15, chainChance: 0.6 }, // abaixo de 30% de vida
}
// Com pouca vida ela cai exausta em vez de morrer: é a hora das correntes. below e recover em % da vida
const EXHAUSTION = { enabled: 1, below: 10, ticks: 500, recover: 35, vulnerable: 0 }
tune(["kurama_boss"], {
    exhausted_instead_of_dying: [EXHAUSTION, "enabled", { max: 1, integer: true }], exhausted_below_health_percent: [EXHAUSTION, "below", { min: 1, max: 90 }],
    exhausted_seconds: [EXHAUSTION, "ticks", { min: 1, max: 600, x: 20 }], health_percent_when_she_gets_up: [EXHAUSTION, "recover", { min: 1, max: 100 }],
    can_be_hurt_while_exhausted: [EXHAUSTION, "vulnerable", { max: 1, integer: true }],
})
const FAR = 26 // a partir daqui ela corre até o alvo
const BIJUUDAMA_COOLDOWN = 240
const FIGHT_RANGE = 64
const CALM_AFTER = 600 // ticks sem ninguém por perto até ela sossegar

// Medidas do modelo (escala 6, cerca de 22 blocos de altura), em blocos à frente e acima dos pés
const MOUTH = { front: 16.5, height: 14.7 } // na pose da bijuudama
const PAW = { front: 18, height: 0.4 }, TAILS = { front: 24, height: 0.4 }

const fights = new Map() // id do boss -> estado da luta

//-----------------AUXILIARES------------------------//
const up = (pos, y) => ({ x: pos.x, y: pos.y + y, z: pos.z })
const bodyPoint = (fight, { front, height }) => up(addVec(fight.boss.location, fight.dir, front), height)
const face = ({ boss, dir }) => boss.setRotation({ x: 0, y: Math.atan2(-dir.x, dir.z) * 180 / Math.PI })

function aimAt(fight) {
    if (!fight.target?.isValid() || fight.target.id === fight.boss.id) return
    fight.dir = flatDirection(fight.boss.location, fight.target.location)
    face(fight)
}

const dust = (dim, pos, size) => {
    effect(dim, "fox:te_poeira", pos, { tam: size })
    effect(dim, "fox:te_pedras", pos, { tam: size * 0.6 })
}

/** Pancada no chão: acerta quem está perto do ponto e solta uma onda que se escapa pulando */
function slam(boss, center, { radius, damage, reach }) {
    const { dimension: dim } = boss, perTick = 0.9, hitTargets = new Set()
    for (const target of victims(boss, center, radius)) {
        hitTargets.add(target.id)
        hurt(boss, target, damage, flatDirection(center, target.location), 1.8, 0.7, true)
    }
    dust(dim, center, radius * 0.6)
    effect(dim, "fox:ku_onda", up(center, 0.3), { vel: perTick * 20, vida: reach / perTick / 20 })
    sound(dim, "random.explode", center, 3, 0.7)
    sound(dim, "mob.warden.dig", center, 3, 0.8)
    repeatEvery(reach / perTick, t => {
        const front = t * perTick
        if (t % 3 === 0) for (let i = 0; i < 10; i++) {
            const a = i * Math.PI / 5 + t
            effect(dim, "fox:te_poeira", addVec(center, { x: Math.cos(a) * front, y: 0.2, z: Math.sin(a) * front }), { tam: 1.4 })
        }
        for (const target of victims(boss, center, front + 4)) {
            const d = flatDist(target.location, center)
            if (hitTargets.has(target.id) || d > front + 0.7 || d < front - 1.5) continue
            if (!target.isOnGround || Math.abs(target.location.y - center.y) > 3) continue
            hitTargets.add(target.id)
            hurt(boss, target, damage * 0.5, flatDirection(center, target.location), 1.2, 0.6)
        }
    })
}

//-----------------BIJUUDAMA------------------------//
function chargeBall(fight, pos, radius) {
    fight.ball ??= createBall(fight.boss.dimension)
    fight.ball.show(pos, radius)
}
function dropBall(fight) {
    fight.ball?.remove()
    fight.ball = undefined
}

// Da boca até onde o alvo vai estar quando o tiro chegar
function predictAim({ target, boss, dir }, mouth, speed) {
    if (!target?.isValid() || target.id === boss.id) return direction(mouth, addVec(boss.location, dir, 30))
    const ticks = Math.hypot(flatDist(mouth, target.location), MOUTH.height) / speed, v = target.getVelocity()
    return direction(mouth, addVec(target.location, { x: v.x, y: 0, z: v.z }, ticks * 0.7))
}

function shootBall(fight, { size, speed, radius, damage }) {
    const { boss } = fight, dim = boss.dimension, mouth = bodyPoint(fight, MOUTH), ball = fight.ball ?? createBall(dim)
    fight.ball = undefined
    effect(dim, "fox:bj_anel", mouth, { tam: size * 1.5 })
    sound(dim, "mob.wither.shoot", mouth, 5, 0.5)
    shakeCamera(boss, 0.8, 0.3)
    projectileJutsu(boss, mouth, predictAim(fight, mouth, speed), {
        speed, radius: 2,
        onAbsorb: () => ball.remove(),
        onFly(p, t) {
            ball.show(p, size)
            if (t % 3 === 0) effect(dim, "fox:bj_sugar", p, { tam: size * 0.7 })
        },
        onHit(p) {
            ball.remove()
            bijuudamaExplosion(boss, p, radius, damage)
        },
    })
}

//-----------------ATAQUES------------------------//
// step(fight, t) roda a cada tick; o ataque termina em lifetime ou se devolver true. Os tempos são os das animações
// (animations/kurama/kurama_luta.animation.json). weight(d, fight): chance de ser escolhido conforme a distância do alvo.
const SHOT = { start: 22, interval: 14, count: 3 }, CHARGE = 70
const ATTACKS = {
    garra: {
        lifetime: 30,
        weight: d => d < 22 ? 4 : 0,
        step(fight, t) {
            const { boss } = fight, dim = boss.dimension
            if (t < 10) aimAt(fight)
            if (t === 6) sound(dim, "mob.ravager.roar", boss.location, 3, 0.9)
            if (t !== 16) return
            sound(dim, "item.trident.riptide_3", boss.location, 3, 0.6)
            shakeCamera(boss, 0.8, 0.4)
            dust(dim, bodyPoint(fight, PAW), 3)
            for (const target of victims(boss, boss.location, 24)) {
                const dir = flatDirection(boss.location, target.location)
                if (dir.x * fight.dir.x + dir.z * fight.dir.z > 0.35) hurt(boss, target, DAMAGE.claw, dir, 3, 0.5, true)
            }
        },
    },
    patada: {
        lifetime: 32,
        weight: d => d < 24 ? 3 : d < 34 ? 1 : 0,
        step(fight, t) {
            const { boss } = fight
            if (t < 11) aimAt(fight)
            if (t === 11) effect(boss.dimension, "fox:sk_aviso", bodyPoint(fight, PAW), { raio: 6, vida: 0.3 })
            if (t !== 17) return
            shakeCamera(boss, 1.8, 0.6)
            slam(boss, bodyPoint(fight, PAW), { radius: 6, damage: DAMAGE.stomp, reach: 22 })
        },
    },
    // As nove caudas passam por cima dela e batem juntas no chão
    caudas: {
        lifetime: 34,
        weight: d => d > 14 && d < 36 ? 4 : 1,
        step(fight, t) {
            const { boss } = fight, spot = bodyPoint(fight, TAILS)
            if (t < 9) aimAt(fight)
            if (t === 9) {
                effect(boss.dimension, "fox:sk_aviso", spot, { raio: 9, vida: 0.55 })
                sound(boss.dimension, "item.trident.riptide_2", boss.location, 4, 0.5)
            }
            if (t !== 20) return
            shakeCamera(boss, 2, 0.7)
            for (const side of [-6, 6]) dust(boss.dimension, addVec(spot, { x: fight.dir.z, y: 0, z: -fight.dir.x }, side), 4)
            slam(boss, spot, { radius: 9, damage: DAMAGE.tails, reach: 14 })
        },
    },
    bijudama: {
        lifetime: 90,
        weight: (d, fight) => fight.phase > 1 && mc.system.currentTick >= fight.bijuudamaReadyAt ? (d > 18 ? 9 : 5) : 0,
        step(fight, t) {
            const { boss } = fight, dim = boss.dimension, mouth = bodyPoint(fight, MOUTH)
            if (t < CHARGE) aimAt(fight)
            if (t === 0) {
                fight.damageTaken = 0
                fight.bijuudamaReadyAt = mc.system.currentTick + BIJUUDAMA_COOLDOWN
                notify(boss, "§5BIJUUDAMA! §c", text("boss.interrupt"))
                sound(dim, "mob.warden.sonic_charge", mouth, 5, 0.5)
            }
            if (t === CHARGE) return shootBall(fight, { size: 4, speed: 1.5, radius: 15, damage: DAMAGE.bijuudama })
            if (t > CHARGE) return
            if (fight.damageTaken >= RULES.interrupt) {
                dropBall(fight)
                bijuudamaExplosion(boss, mouth, 7, 0)
                const health = boss.getComponent("minecraft:health")
                health.setCurrentValue(Math.max(1, health.currentValue - RULES.backfire))
                notify(boss, "§a", text("boss.backfire"))
                fight.nextOne = "atordoada"
                return true
            }
            if (t < 12) return // ela ainda está abrindo a boca
            const part = (t - 12) / (CHARGE - 12), size = 0.4 + part * 3.6
            chargeBall(fight, mouth, size)
            if (t % 3 === 0) effect(dim, "fox:bj_sugar", mouth, { tam: 1.5 + part * 2.4 })
            if (t % 20 === 10) effect(dim, "fox:bj_anel", mouth, { tam: size * 1.4 })
            if (t % 10 === 0) shakeCamera(boss, (0.2 + part * 0.7).toFixed(1), 0.6)
        },
    },
    rajada: {
        lifetime: 66,
        weight: (d, fight) => fight.phase === 3 ? 5 : 0,
        step(fight, t) {
            aimAt(fight)
            const shot = (t - SHOT.start) / SHOT.interval
            if (shot > SHOT.count - 1) return
            if (Number.isInteger(shot) && shot >= 0) return shootBall(fight, { size: 1.5, speed: 1.7, radius: 7, damage: DAMAGE.barrage })
            const mouth = bodyPoint(fight, MOUTH), charge = shot < 0 ? t / SHOT.start : shot % 1
            chargeBall(fight, mouth, 0.3 + charge * 1.2)
            if (t % 3 === 0) effect(fight.boss.dimension, "fox:bj_sugar", mouth, { tam: 1.2 })
        },
    },

    // Os dois abaixo não são sorteados: vêm da troca de fase e da bijuudama interrompida
    rugido: {
        lifetime: 50,
        step(fight, t) {
            const { boss } = fight, dim = boss.dimension
            if (t === 10) {
                sound(dim, "mob.enderdragon.growl", boss.location, 6, 0.55)
                sound(dim, "mob.ravager.roar", boss.location, 5, 0.5)
                shakeCamera(boss, 2, 1.6)
                if (fight.shout) notify(boss, fight.phase === 3 ? "§4" : "§6", text(fight.shout))
                fight.shout = undefined
            }
            if (t < 10 || t > 40) return
            if (t % 6 === 4) effect(dim, "fox:ku_onda", up(boss.location, 1 + (t % 4) * 3), { vel: 30, vida: 0.9 })
            if (t % 5 === 0) effect(dim, "fox:ku_aura", boss.location, { tam: 2.2 })
            if (t % 10 === 0) for (const target of victims(boss, boss.location, 22)) hurt(boss, target, 2, flatDirection(boss.location, target.location), 2.6, 0.3, true)
        },
    },
    atordoada: {
        lifetime: 80, pose: "exausta",
        step({ boss }, t) { if (t === 0) sound(boss.dimension, "mob.ravager.stun", boss.location, 4, 0.5) },
    },
}
// Golpes que combinam: o primeiro abre caminho para o segundo
const COMBOS = { garra: ["patada", "caudas"], patada: ["garra", "caudas"], caudas: ["garra"], bijudama: ["rugido"] }

//-----------------CONTROLE DA LUTA------------------------//
function healthPart(boss) {
    const health = boss.getComponent("minecraft:health")
    return health.currentValue / health.effectiveMax * 100
}
// Na luta do portão do selo ela só vai até inner.below: as fases são contadas até lá
function currentPhase({ boss, inner }) {
    const below = inner?.below ?? 0, part = (healthPart(boss) - below) / (100 - below) * 100
    return part <= 30 ? 3 : part <= 60 ? 2 : 1
}
const setSpeed = (boss, value) => boss.getComponent("minecraft:movement")?.setCurrentValue(isHeld(boss) || isStunned(boss) ? 0 : value)

function findTarget(boss) {
    const [player] = boss.dimension.getPlayers({
        location: boss.location, maxDistance: FIGHT_RANGE, closest: 1, excludeGameModes: [mc.GameMode.creative, mc.GameMode.spectator],
    })
    return player ?? (boss.target?.isValid() ? boss.target : undefined)
}

// Calma, ela só passeia. Com attacks_first em 0, só luta depois de apanhar
function setAngry(fight, angry) {
    if (fight.angry === angry) return
    fight.angry = angry
    fight.boss.triggerEvent(angry ? "fox:lutar" : "fox:sossegar")
}

function begin(fight, name) {
    fight.attack = name
    fight.t = 0
    fight.nextOne = undefined
    setSpeed(fight.boss, 0)
    fight.boss.setProperty("fox:ataque", ATTACKS[name].pose ?? name)
}

function finishAttack(fight) {
    const { boss, attack, phase } = fight
    fight.latest = attack
    fight.attack = undefined
    dropBall(fight)
    boss.setProperty("fox:ataque", "none")
    setSpeed(boss, PHASES[phase].speed)
    const combo = COMBOS[attack]
    // um golpe emendado não puxa um terceiro: sobra tempo para o jogador revidar
    if (combo && !fight.chained && !fight.nextOne && Math.random() < PHASES[phase].chainChance) {
        fight.nextOne = combo[Math.floor(Math.random() * combo.length)]
        fight.chained = true
    } else fight.chained = false
    fight.wait = fight.nextOne ? 8 : PHASES[phase].wait // com outro golpe na fila, só o tempo de a animação voltar ao normal
}

function chooseAttack(fight) {
    const d = flatDist(fight.boss.location, fight.target.location), options = []
    let total = 0
    for (const name in ATTACKS) {
        const weight = (ATTACKS[name].weight?.(d, fight) ?? 0) * (name === fight.latest ? 0.25 : 1) // evita repetir
        if (weight > 0) options.push([name, total += weight])
    }
    const luck = Math.random() * total
    return options.find(([, limit]) => luck < limit)?.[0]
}

function chase({ boss, target, phase }) {
    if (mc.system.currentTick % 10 !== 0) return
    const farAway = target?.isValid() && target.dimension.id === boss.dimension.id && flatDist(boss.location, target.location) > FAR
    setSpeed(boss, PHASES[phase].speed * (farAway ? 1.6 : 1))
}

function update(fight) {
    const { boss } = fight, now = mc.system.currentTick
    if (fight.bound) return holdStill(fight)
    if (fight.exhausted !== undefined) return rest(fight)
    if (now % 10 === 0 && boss.getProperty("fox:selavel") !== canCollapse(fight)) boss.setProperty("fox:selavel", canCollapse(fight))
    if (canCollapse(fight) && healthPart(boss) <= (fight.inner?.below ?? EXHAUSTION.below)) return collapse(fight)
    if (!fight.angry) {
        if (now % 20 !== 0) return
        if (!RULES.attacksFirst && !fight.inner || !findTarget(boss)) return setSpeed(boss, 0.2)
        setAngry(fight, true)
    }
    if (isHeld(boss)) setSpeed(boss, 0) // continua atacando quem estiver perto
    if (isStunned(boss)) {
        if (fight.attack) finishAttack(fight)
        return setSpeed(boss, 0)
    }
    const phase = currentPhase(fight)
    if (phase > fight.phase) {
        if (fight.attack) finishAttack(fight)
        fight.phase = phase
        fight.shout = `kurama.phase${phase}`
        begin(fight, "rugido")
    }
    if (fight.phase > 1 && now % 14 === 0) effect(boss.dimension, "fox:ku_aura", boss.location, { tam: fight.phase * 0.6 })

    if (fight.attack) {
        const attack = ATTACKS[fight.attack]
        const finished = attack.step(fight, fight.t) === true
        if (finished || ++fight.t >= attack.lifetime) finishAttack(fight)
        return
    }
    if (--fight.wait > 0) return chase(fight)
    fight.target = findTarget(boss)
    if (!fight.target) {
        fight.wait = 20
        fight.alone = (fight.alone ?? 0) + 20
        if (fight.alone >= CALM_AFTER) setAngry(fight, false)
        return
    }
    fight.alone = 0
    aimAt(fight)
    const name = fight.nextOne ?? chooseAttack(fight)
    if (name) begin(fight, name)
}

//-----------------EXAUSTA------------------------//
// Só enquanto o mundo aceita mais um jinchuuriki dela; depois disso, ela morre como qualquer chefe
const canCollapse = ({ inner }) => !!inner || EXHAUSTION.enabled > 0 && KURAMA.hasRoom()

function holdStill({ boss, facing }) {
    setSpeed(boss, 0)
    boss.setRotation(facing)
}

function collapse(fight) {
    const { boss } = fight, dim = boss.dimension, pos = boss.location
    if (fight.attack) finishAttack(fight)
    setAngry(fight, false)
    fight.exhausted = 0
    fight.nextOne = undefined
    fight.facing = boss.getRotation()
    boss.setProperty("fox:ataque", "exausta")
    boss.setProperty("fox:exausto", EXHAUSTION.vulnerable < 1)
    if (fight.inner) fight.inner.onWeak()
    else notify(boss, "§6", text("kurama.exhausted"))
    shakeCamera(boss, 1.6, 1.2)
    sound(dim, "mob.ravager.stun", pos, 5, 0.45)
    mc.system.runTimeout(() => { // o corpo dela chega ao chão
        if (!boss.isValid()) return
        for (let i = 0; i < 8; i++) dust(dim, addVec(pos, { x: Math.cos(i * 0.785) * 8, y: 0.3, z: Math.sin(i * 0.785) * 8 }), 4)
        sound(dim, "random.explode", pos, 3, 0.5)
        shakeCamera(boss, 1.4, 0.5)
    }, 12)
}

function getUp(fight, shout) {
    const { boss } = fight, health = boss.getComponent("minecraft:health")
    fight.exhausted = fight.bound = undefined
    boss.setProperty("fox:exausto", false)
    boss.setProperty("fox:selo", 0)
    health.setCurrentValue(Math.max(health.currentValue, health.effectiveMax * EXHAUSTION.recover / 100))
    fight.phase = currentPhase(fight)
    setAngry(fight, true)
    fight.shout = shout
    begin(fight, "rugido")
}

function rest(fight) {
    const { boss } = fight, t = fight.exhausted
    holdStill(fight)
    if (t % 40 === 10) {
        const head = flatDirection({ x: 0, y: 0, z: 0 }, boss.getViewDirection())
        effect(boss.dimension, "fox:te_poeira", up(addVec(boss.location, head, 17), 0.6), { tam: 2 }) // a respiração levanta poeira
        sound(boss.dimension, "mob.ravager.stun", boss.location, 2, 0.4)
    }
    if (++fight.exhausted >= EXHAUSTION.ticks && !fight.inner) getUp(fight, "kurama.got_up")
}

//-----------------PARA O SELAMENTO (chainSealing.js)------------------------//
/** A Kurama exausta mais perto do ponto e que ninguém está prendendo, ou undefined */
export const exhaustedKurama = (dim, pos, reach) => [...fights.values()]
    .filter(({ boss, exhausted, bound, inner }) => exhausted !== undefined && !bound && !inner && boss.isValid() && boss.dimension.id === dim.id && flatDist(boss.location, pos) <= reach)
    .sort((a, b) => flatDist(a.boss.location, pos) - flatDist(b.boss.location, pos))[0]?.boss

/** As correntes a prendem: ela para o que estiver fazendo e passa a resistir */
export function bindKurama(boss) {
    const fight = fights.get(boss.id)
    if (!fight) return
    fight.bound = true
    boss.setProperty("fox:exausto", true) // presa, ninguém a fere nem a rouba de quem a está selando
    boss.setProperty("fox:ataque", "presa")
}
/** part (0 a 1): quanto as correntes estão vencendo; muda a pose dela */
export const pullKurama = (boss, part) => { if (boss.isValid()) boss.setProperty("fox:forca", Math.max(0, Math.min(1, part))) }
/** part (0 a 1): quanto dela já virou chakra */
export const dissolveKurama = (boss, part) => { if (boss.isValid()) boss.setProperty("fox:selo", part) }
/** As correntes arrebentam e ela se levanta */
export function breakFree(boss, shout = "kurama.broke_free") {
    const fight = fights.get(boss.id)
    if (fight?.bound && boss.isValid()) getUp(fight, shout)
}
/** A luta dentro do portão do selo (ninja/kuramaTrial.js): ela ataca sempre e, com below % da vida, cai e fica caída. onWeak: chamado nessa hora */
export function fightInside(boss, below, onWeak) {
    register(boss)
    const fight = fights.get(boss.id)
    fight.inner = { below, onWeak }
    fight.wait = 60
    fight.phase = 1
    boss.setProperty("fox:selavel", true)
}
/** Selada: some sem morrer */
export function takeKurama(boss) {
    fights.delete(boss.id)
    if (boss.isValid()) boss.remove()
}

// Enviado pelo damage_sensor do entities/kurama/kurama.json, que barra o golpe que a mataria
mc.system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    const fight = id === "fox:kurama_golpe_final" && sourceEntity && fights.get(sourceEntity.id)
    if (fight && fight.exhausted === undefined && !fight.bound) collapse(fight)
})

//-----------------REGISTRO------------------------//
function register(boss) {
    if (fights.has(boss.id)) return
    fights.set(boss.id, {
        boss, phase: currentPhase({ boss }), inner: undefined, dir: { x: 0, y: 0, z: 1 }, t: 0, wait: 40, bijuudamaReadyAt: 0, chained: false, damageTaken: 0, angry: undefined,
        target: undefined, attack: undefined, latest: undefined, nextOne: undefined, exhausted: undefined, bound: undefined,
    })
    // se o mundo fechou no meio de um ataque ou do selamento, volta ao normal
    boss.setProperty("fox:ataque", "none")
    boss.setProperty("fox:exausto", false)
    boss.setProperty("fox:selo", 0)
    boss.setProperty("fox:selavel", canCollapse({}))
    setAngry(fights.get(boss.id), false)
}

mc.system.runInterval(() => {
    if (mc.system.currentTick % 40 === 0) {
        const dimensions = new Set(mc.world.getAllPlayers().map(player => player.dimension))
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
            console.error(`[kurama] error in ${fight.attack}: ${error}`)
            dropBall(fight)
            fights.delete(id) // é registrada de novo em até 2 segundos
        }
    }
})

mc.world.afterEvents.entityHurt.subscribe(({ hurtEntity, damage }) => {
    const fight = fights.get(hurtEntity.id)
    if (!fight) return
    fight.damageTaken += damage
    if (!fight.angry && fight.exhausted === undefined && !fight.bound) setAngry(fight, true)
}, { entityTypes: [TYPE] })

mc.world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    const fight = fights.get(deadEntity.id)
    if (fight) dropBall(fight)
    fights.delete(deadEntity.id)
    if (!deadEntity.isValid()) return
    const { dimension: dim, location: pos } = deadEntity
    shakeCamera(deadEntity, 3, 2)
    sound(dim, "mob.enderdragon.death", pos, 5, 0.8)
    repeatEvery(30, t => {
        if (t % 3 === 0) effect(dim, "fox:ku_vortice", addVec(pos, { x: pickRandom(-5, 5), y: pickRandom(0, 12), z: pickRandom(-5, 5) }), { tam: 4 })
    })
}, { entityTypes: [TYPE] })
