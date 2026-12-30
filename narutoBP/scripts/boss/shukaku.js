import * as mc from "@minecraft/server"
import { explodeBijuudama } from "../jutsus/explosion.js"
import { createBall } from "../jutsus/bijuudamaBall.js"
import { tune } from "../ninja/loadBalance.js"
import { msg, t as text } from "../ninja/text.js"
import { absorb, absorberNear, absorbHit } from "../ninja/absorb.js"
import { blockHit } from "../ninja/shield.js"
import { isHeld, isStunned } from "../ninja/strength.js"

// Luta contra o Shukaku. O JSON da entidade só cuida de andar e escolher alvo;
// quem decide, anima e aplica os ataques é este arquivo.
// Cada ataque liga a propriedade "fox:ataque", que o resource pack usa para animar.

//-----------------CONFIGURAÇÃO------------------------//
const TYPE = "fox:shukaku"
const DAMAGE = { claw: 18, stomp: 20, tail: 14, vacuum: 18, eruption: 16, bijuudama: 45, barrage: 22 }
tune(["shukaku_boss"], {
    claw_damage: [DAMAGE, "claw"], stomp_damage: [DAMAGE, "stomp"], tail_damage: [DAMAGE, "tail"], breath_damage: [DAMAGE, "vacuum"],
    eruption_damage: [DAMAGE, "eruption"], bijuudama_damage: [DAMAGE, "bijuudama"], bijuudama_barrage_damage: [DAMAGE, "barrage"],
})
// wait: ticks entre ataques. chainChance: chance de um golpe puxar outro (ver COMBOS)
const PHASES = {
    1: { speed: 0.36, wait: 34, orbs: 1, eruptions: 1, chainChance: 0.25 },
    2: { speed: 0.44, wait: 22, orbs: 2, eruptions: 2, chainChance: 0.5 }, // abaixo de 50% de vida
    3: { speed: 0.5, wait: 14, orbs: 3, eruptions: 2, chainChance: 0.6 }, // abaixo de 30% de vida
}
const FAR = 24 // a partir daqui ele corre até o alvo
const INTERRUPT = { damage: 30 } // durante a carga da bijudama
tune(["shukaku_boss"], { damage_to_interrupt_bijuudama: [INTERRUPT, "damage", { min: 1 }] })
const BACKFIRE_DAMAGE = 60 // a bijudama interrompida explode na boca dele
const BIJUUDAMA_COOLDOWN = 180
const FOG_RADIUS = 60
const FIGHT_RANGE = 64

// Medidas do modelo (ele tem escala 5, cerca de 30 blocos de altura)
const MOUTH = { front: 9, height: 23 }
const HAND = { front: 13, height: 1 }

const fights = new Map() // id do boss -> estado da luta

//-----------------AUXILIARES------------------------//
const addVec = (a, b, scale = 1) => ({ x: a.x + b.x * scale, y: a.y + b.y * scale, z: a.z + b.z * scale })
const flatDist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
const pickRandom = (min, max) => min + Math.random() * (max - min)

function direction(from, toward) {
    const d = { x: toward.x - from.x, y: toward.y - from.y, z: toward.z - from.z }
    const scaleSize = Math.hypot(d.x, d.y, d.z) || 1
    return { x: d.x / scaleSize, y: d.y / scaleSize, z: d.z / scaleSize }
}
const flatDirection = (from, toward) => direction({ ...from, y: 0 }, { ...toward, y: 0 })

function effect(dim, name, pos, variables = {}) {
    const vars = new mc.MolangVariableMap()
    for (const key in variables) vars.setFloat("variable." + key, variables[key])
    // falha em chunk não carregado; é só visual
    try { dim.spawnParticle(name, pos, vars) } catch { }
}

function sound(dim, name, pos, volume = 3, pitch = 1) {
    try { dim.playSound(name, pos, { volume, pitch }) } catch { }
}

function shakeCamera(boss, strength, seconds) {
    try { boss.runCommand(`camerashake add @a[r=45] ${strength} ${seconds} positional`) } catch { }
}

function notify(boss, ...text) {
    for (const p of boss.dimension.getPlayers({ location: boss.location, maxDistance: FIGHT_RANGE })) {
        p.onScreenDisplay.setActionBar(msg("§l", ...text)) // o título é usado pelo painel (ninja/hud.js)
    }
}

function victims(boss, pos, radius) {
    return boss.dimension
        .getEntities({ location: pos, maxDistance: radius, excludeFamilies: ["shukaku", "jutsu"] })
        .filter(e => e.hasComponent("minecraft:health"))
}

// physical: golpe do corpo dele (garra, cauda, investida), que não é jutsu e o Caminho Preta não segura
function hurt(boss, target, damage, dir, knockback, height, physical = false) {
    if (!physical && absorbHit(target, "shukaku", boss)) return
    if (blockHit(target, damage)) return // no domo do Mokuton
    try {
        target.applyDamage(damage, { cause: mc.EntityDamageCause.entityAttack, damagingEntity: boss })
        target.applyKnockback(dir.x, dir.z, knockback, height)
    } catch { } // o alvo pode ter morrido ou não aceitar empurrão
}

// Repete fn(t) a cada tick até ela devolver true ou o tempo acabar
function repeatEvery(ticks, fn) {
    let t = 0
    const id = mc.system.runInterval(() => {
        let finished = true
        try { finished = fn(t) === true || ++t >= ticks } catch { }
        if (finished) mc.system.clearRun(id)
    })
}

function groundBelow(dim, pos) {
    const target = dim.getBlockFromRay(addVec(pos, { x: 0, y: 1, z: 0 }), { x: 0, y: -1, z: 0 }, { maxDistance: 24 })
    return { x: pos.x, y: target ? target.block.location.y + 1 : pos.y, z: pos.z }
}

function bodyPoint(fight, measure) {
    return addVec(addVec(fight.boss.location, fight.dir, measure.front), { x: 0, y: measure.height, z: 0 })
}

function aimAt(fight) {
    if (!fight.target.isValid()) return
    fight.dir = flatDirection(fight.boss.location, fight.target.location)
    fight.boss.setRotation({ x: 0, y: Math.atan2(-fight.dir.x, fight.dir.z) * 180 / Math.PI })
}

//-----------------EFEITOS COM DANO------------------------//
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

function explosion(boss, pos, radius, damage) {
    const dim = boss.dimension
    effect(dim, "fox:sk_areia", pos, { tam: radius / 3 })
    effect(dim, "fox:sk_nuvem", pos, { tam: radius / 2 })
    sound(dim, "random.explode", pos, 3, 0.8)
    for (const target of victims(boss, pos, radius)) {
        hurt(boss, target, damage, flatDirection(pos, target.location), 1.5, 0.5)
    }
}

// Projétil controlado por script: anda até bater em algo ou o tempo acabar
function projectileJutsu(boss, origin, dir, { speed, radius, onFly, onHit, onAbsorb }) {
    const dim = boss.dimension
    let pos = origin
    const shot = {}
    repeatEvery(70, t => {
        // passos curtos para não atravessar paredes nem jogadores
        for (let i = 0; i < 2; i++) {
            pos = addVec(pos, dir, speed / 2)
            const absorber = absorberNear(dim, pos, boss.id, radius)
            if (absorber) { // Caminho Preta: some sem explodir
                onAbsorb?.()
                absorb(absorber, shot, "shukaku", undefined, pos, boss)
                return true
            }
            const blockEntity = dim.getBlock(pos)
            if (!blockEntity) return true
            if ((!blockEntity.isAir && !blockEntity.isLiquid) || victims(boss, pos, radius).length > 0) {
                onHit(pos)
                return true
            }
        }
        onFly(pos, t)
        if (t === 69) onHit(pos)
    })
}

// Direção da boca até onde o alvo vai estar quando o tiro chegar
function predictAim(fight, mouth, speed) {
    const { target, boss, dir } = fight
    if (!target.isValid()) return direction(mouth, addVec(boss.location, dir, 25))
    const ticks = Math.hypot(flatDist(mouth, target.location), MOUTH.height) / speed
    const v = target.getVelocity()
    return direction(mouth, addVec(target.location, { x: v.x, y: 0, z: v.z }, ticks * 0.7))
}

// Shinku Taigyoku: esfera de vento comprimido que arremessa longe
function vacuumOrb(fight) {
    const { boss } = fight
    const dim = boss.dimension
    const mouth = bodyPoint(fight, MOUTH)
    const dir = predictAim(fight, mouth, 1.7)
    const wind = { dx: dir.x, dy: dir.y, dz: dir.z }
    sound(dim, "mob.breeze.shoot", mouth, 4, 0.5)
    sound(dim, "random.explode", mouth, 2, 1.7)
    effect(dim, "fox:ve_anel", mouth, { tam: 4, ...wind })
    shakeCamera(boss, 0.6, 0.3)
    projectileJutsu(boss, mouth, dir, {
        speed: 1.7, radius: 2.5,
        onFly(p, t) {
            effect(dim, "fox:ve_esfera", p, { tam: 2.8 })
            if (t % 2 === 0) effect(dim, "fox:ve_anel", p, { tam: 1.6, ...wind })
            if (t % 3 === 0) effect(dim, "fox:te_poeira", p, { tam: 2 })
        },
        onHit(p) {
            effect(dim, "fox:ve_esfera", p, { tam: 5 })
            effect(dim, "fox:ve_anel", p, { tam: 5, dx: 0, dy: 1, dz: 0 })
            effect(dim, "fox:sk_onda", addVec(p, { x: 0, y: 0.4, z: 0 }), { vel: 18, vida: 0.5 })
            effect(dim, "fox:sk_areia", p, { tam: 2 })
            for (let i = 0; i < 6; i++) effect(dim, "fox:ve_corte", addVec(p, { x: pickRandom(-3, 3), y: pickRandom(0, 3), z: pickRandom(-3, 3) }), { tam: 3 })
            sound(dim, "random.explode", p, 3, 1.3)
            sound(dim, "mob.breeze.death", p, 3, 0.6)
            shakeCamera(boss, 1.2, 0.4)
            for (const target of victims(boss, p, 6)) hurt(boss, target, DAMAGE.vacuum, flatDirection(p, target.location), 4, 0.8)
        },
    })
}

function bijuudamaExplosion(boss, pos, radius, damage) {
    const dim = boss.dimension
    const big = radius > 9
    explodeBijuudama(dim, pos, radius)
    // dano cheio no centro, um terço na borda
    for (const target of victims(boss, pos, radius)) {
        const near = 1 - Math.hypot(target.location.x - pos.x, target.location.y - pos.y, target.location.z - pos.z) / radius
        hurt(boss, target, Math.round(damage * (0.33 + 0.67 * Math.max(0, near))), flatDirection(pos, target.location), big ? 5 : 2.5, big ? 1 : 0.6)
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

function releaseBijuudama(fight, { scaleSize, speed, radius, damage }) {
    const { boss } = fight
    const dim = boss.dimension
    const mouth = bodyPoint(fight, MOUTH)
    const dir = predictAim(fight, mouth, speed)
    const ball = fight.ball ?? createBall(dim)
    fight.ball = undefined
    effect(dim, "fox:bj_anel", mouth, { tam: scaleSize * 1.5 })
    sound(dim, "mob.wither.shoot", mouth, 5, 0.5)
    projectileJutsu(boss, mouth, dir, {
        speed, radius: 2,
        onAbsorb: () => ball.remove(),
        onFly(p, t) {
            ball.show(p, scaleSize)
            if (t % 3 === 0) effect(dim, "fox:bj_sugar", p, { tam: scaleSize * 0.7 })
        },
        onHit(p) {
            ball.remove()
            bijuudamaExplosion(boss, p, radius, damage)
        },
    })
}

function eruption(boss, pos, delay) {
    const dim = boss.dimension
    const radius = 3.5
    effect(dim, "fox:sk_aviso", addVec(pos, { x: 0, y: 0.15, z: 0 }), { raio: radius, vida: delay / 20 })
    sound(dim, "dig.sand", pos, 2, 0.5)
    mc.system.runTimeout(() => {
        if (!boss.isValid()) return
        effect(dim, "fox:sk_coluna", pos, { tam: radius / 2 })
        sound(dim, "mob.warden.dig", pos, 2, 1.2)
        for (const target of victims(boss, pos, radius + 1)) {
            if (flatDist(target.location, pos) <= radius) {
                hurt(boss, target, DAMAGE.eruption, flatDirection(pos, target.location), 0.4, 1)
            }
        }
    }, delay)
}

//-----------------ATAQUES------------------------//
// passo(luta, t) roda a cada tick; o ataque termina na duração ou se devolver true.
// peso(d, luta) é a chance de ser escolhido conforme a distância do alvo.
// Ritmo da animação de sopro (animation.shukaku.vacuo): 1º disparo e intervalo, em ticks
const SHOT = { start: 22, interval: 14 }
const ATTACKS = {
    // Patada em arco na frente dele
    garra: {
        lifetime: 30,
        weight: d => d < 17 ? 4 : 0,
        step(fight, t) {
            const { boss } = fight
            if (t < 10) aimAt(fight)
            if (t === 8) sound(boss.dimension, "mob.ravager.roar", boss.location, 3, 0.8)
            if (t >= 12 && t <= 19) { // rastro acompanha a mão
                const a = Math.atan2(fight.dir.z, fight.dir.x) + (t - 15.5) * 0.3
                for (const radius of [11, 13.5, 16]) {
                    effect(boss.dimension, "fox:sk_traco", addVec(boss.location, { x: Math.cos(a) * radius, y: 2 + (19 - t) * 0.6, z: Math.sin(a) * radius }), { tam: 1.4 })
                }
            }
            if (t !== 16) return
            sound(boss.dimension, "item.trident.riptide_3", boss.location, 3, 0.6)
            shakeCamera(boss, 0.8, 0.4)
            for (const target of victims(boss, boss.location, 19)) {
                const dir = flatDirection(boss.location, target.location)
                if (dir.x * fight.dir.x + dir.z * fight.dir.z > 0.3) hurt(boss, target, DAMAGE.claw, dir, 3, 0.5, true)
            }
        },
    },

    // Soco no chão que solta uma onda de choque (pule para escapar)
    esmagar: {
        lifetime: 30,
        weight: d => d < 17 ? 3 : d < 26 ? 1 : 0,
        step(fight, t) {
            const { boss } = fight
            if (t < 12) aimAt(fight)
            const hand = bodyPoint(fight, HAND)
            if (t === 0) effect(boss.dimension, "fox:sk_aviso", addVec(hand, { x: 0, y: -0.8, z: 0 }), { raio: 5, vida: 0.85 })
            if (t !== 17) return
            shakeCamera(boss, 1.8, 0.7)
            explosion(boss, hand, 5, DAMAGE.stomp)
            shockwave(boss, addVec(hand, { x: 0, y: -1, z: 0 }), DAMAGE.stomp * 0.6)
        },
    },

    // Giro com a cauda que afasta quem está colado ou nas costas
    cauda: {
        lifetime: 28,
        weight: (d, fight) => d < 13 ? (victims(fight.boss, fight.boss.location, 13).length > 1 ? 5 : 2) : 0,
        step(fight, t) {
            const { boss } = fight
            if (t === 2) sound(boss.dimension, "mob.ravager.stun", boss.location, 3, 0.7)
            if (t < 10 || t > 22) return
            const a = Math.atan2(-fight.dir.z, -fight.dir.x) + (t - 10) / 12 * Math.PI * 2
            for (const radius of [10, 14, 18]) {
                effect(boss.dimension, "fox:sk_nuvem", addVec(boss.location, { x: Math.cos(a) * radius, y: 1, z: Math.sin(a) * radius }), { tam: 1.5 })
            }
            if (t !== 14) return
            sound(boss.dimension, "item.trident.riptide_2", boss.location, 3, 0.5)
            shakeCamera(boss, 1, 0.5)
            for (const target of victims(boss, boss.location, 18)) {
                hurt(boss, target, DAMAGE.tail, flatDirection(boss.location, target.location), 4, 0.6, true)
            }
        },
    },

    // Shinku Taigyoku: puxa o ar (e quem está perto) e solta esferas de vácuo
    vacuo: {
        lifetime: 66,
        weight: d => d > 26 ? 5 : d > 12 ? 3 : 1,
        step(fight, t) {
            const { boss } = fight
            const dim = boss.dimension
            aimAt(fight)
            const shot = (t - SHOT.start) / SHOT.interval
            if (shot >= PHASES[fight.phase].orbs) return true
            if (Number.isInteger(shot) && shot >= 0) return vacuumOrb(fight)
            const mouth = bodyPoint(fight, MOUTH)
            if (t === 0) sound(dim, "mob.breeze.inhale", mouth, 4, 0.5)
            const charge = t < SHOT.start ? t / SHOT.start : 0.5
            effect(dim, "fox:ve_esfera", mouth, { tam: 0.4 + charge * 2.4 })
            if (t % 3 === 0) effect(dim, "fox:ve_sugar", mouth, { tam: 3.5 })
            if (t < SHOT.start && t % 6 === 3) {
                for (const target of victims(boss, boss.location, 28)) {
                    const toward = flatDirection(target.location, boss.location)
                    if (toward.x * fight.dir.x + toward.z * fight.dir.z < -0.3) try { target.applyKnockback(toward.x, toward.z, 0.7, 0.1) } catch { }
                }
            }
        },
    },

    // Areia explode embaixo de cada jogador depois de um aviso no chão
    erupcao: {
        lifetime: 40,
        weight: d => d > 14 ? 3 : 1,
        step(fight, t) {
            const { boss } = fight
            const dim = boss.dimension
            if (t === 0) sound(dim, "mob.warden.angry", boss.location, 3, 0.7)
            if (t < 8 || (t - 8) % 10 !== 0 || (t - 8) / 10 >= PHASES[fight.phase].eruptions) return
            const playersNear = dim.getPlayers({ location: boss.location, maxDistance: 48, excludeGameModes: [mc.GameMode.spectator] })
            const targets = playersNear.length > 0 ? playersNear : [fight.target]
            for (const target of targets) {
                if (!target.isValid()) continue
                eruption(boss, groundBelow(dim, target.location), 22)
                // extras em volta fecham as rotas de fuga nas fases finais
                for (let i = 1; i < fight.phase; i++) {
                    const a = Math.random() * Math.PI * 2
                    eruption(boss, groundBelow(dim, addVec(target.location, { x: Math.cos(a), y: 0, z: Math.sin(a) }, pickRandom(5, 9))), 26)
                }
            }
        },
    },

    // Fase 3: carrega uma bijudama enorme. Dano suficiente faz ela explodir na boca dele
    bijudama: {
        lifetime: 90,
        weight: (d, fight) => fight.phase === 3 && mc.system.currentTick >= fight.bijuudamaReadyAt ? 12 : 0,
        step(fight, t) {
            const { boss } = fight
            const dim = boss.dimension
            aimAt(fight)
            const mouth = bodyPoint(fight, MOUTH)
            if (t === 0) {
                fight.damageTaken = 0
                fight.bijuudamaReadyAt = mc.system.currentTick + BIJUUDAMA_COOLDOWN
                notify(boss, "§5BIJUUDAMA! §c", text("boss.interrupt"))
                sound(dim, "mob.warden.sonic_charge", mouth, 5, 0.5)
            }
            if (t < 70) {
                if (fight.damageTaken >= INTERRUPT.damage) {
                    dropBall(fight)
                    bijuudamaExplosion(boss, mouth, 7, 0)
                    const health = boss.getComponent("minecraft:health")
                    health.setCurrentValue(Math.max(1, health.currentValue - BACKFIRE_DAMAGE))
                    notify(boss, "§a", text("boss.backfire"))
                    fight.nextOne = "atordoado"
                    return true
                }
                const scaleSize = 0.4 + t / 70 * 3.4
                chargeBall(fight, mouth, scaleSize)
                if (t % 3 === 0) effect(dim, "fox:bj_sugar", mouth, { tam: 1.5 + t / 30 })
                if (t % 20 === 10) effect(dim, "fox:bj_anel", mouth, { tam: scaleSize * 1.4 })
                if (t % 10 === 0) shakeCamera(boss, (0.2 + t / 100).toFixed(1), 0.6)
                return
            }
            if (t === 70) releaseBijuudama(fight, { scaleSize: 3.8, speed: 1.5, radius: 14, damage: DAMAGE.bijuudama })
        },
    },

    // Fase 3: três bijudamas menores em sequência
    rajada: {
        lifetime: 66,
        weight: (d, fight) => fight.phase === 3 ? 6 : 0,
        step(fight, t) {
            aimAt(fight)
            const shot = (t - SHOT.start) / SHOT.interval
            if (shot >= 3) return true
            if (Number.isInteger(shot) && shot >= 0) return releaseBijuudama(fight, { scaleSize: 1.4, speed: 1.7, radius: 7, damage: DAMAGE.barrage })
            if (shot > 2) return // já soltou as três
            const mouth = bodyPoint(fight, MOUTH)
            const charge = t < SHOT.start ? t / SHOT.start : (shot % 1)
            chargeBall(fight, mouth, 0.3 + charge * 1.1)
            if (t % 3 === 0) effect(fight.boss.dimension, "fox:bj_sugar", mouth, { tam: 1.2 })
        },
    },

    // Os dois abaixo não são sorteados: vêm da troca de fase e da interrupção
    rugido: {
        lifetime: 50,
        step(fight, t) {
            const { boss } = fight
            if (t === 10) {
                sound(boss.dimension, "mob.enderdragon.growl", boss.location, 5, 0.6)
                notify(boss, fight.phase === 3 ? "§4" : "§6", text(fight.phase === 3 ? "boss.phase3" : "boss.phase2"))
                shakeCamera(boss, 2, 1.8)
            }
            if (t < 10 || t > 40) return
            if (t % 5 === 0) {
                effect(boss.dimension, "fox:sk_onda", addVec(boss.location, { x: 0, y: 1 + (t % 3) * 3, z: 0 }), { vel: 30, vida: 0.9 })
                effect(boss.dimension, "fox:sk_aura", boss.location, { tam: 2 })
            }
            if (t % 10 !== 0) return
            for (const target of victims(boss, boss.location, 20)) {
                hurt(boss, target, 2, flatDirection(boss.location, target.location), 2.5, 0.3, true)
            }
        },
    },
    atordoado: {
        lifetime: 80,
        step(fight, t) {
            const { boss } = fight
            if (t === 0) sound(boss.dimension, "mob.ravager.stun", boss.location, 4, 0.5)
            if (t % 10 === 0) effect(boss.dimension, "fox:sk_nuvem", bodyPoint(fight, MOUTH), { tam: 1 })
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
    garra: ["esmagar", "cauda"],
    esmagar: ["garra", "erupcao"],
    cauda: ["vacuo"], // afasta e atira
    erupcao: ["vacuo"], // atira em quem está fugindo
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
    setSpeed(fight.boss, 0)
    fight.boss.setProperty("fox:ataque", name)
}

function finishAttack(fight) {
    const { boss, attack, phase } = fight
    fight.latest = attack
    fight.attack = undefined
    dropBall(fight) // se sobrou uma que não foi disparada
    boss.setProperty("fox:ataque", "none")
    setSpeed(boss, PHASES[phase].speed)
    fight.wait = PHASES[phase].wait
    const combo = COMBOS[attack]
    // um golpe emendado não puxa um terceiro: sobra tempo para o jogador revidar
    if (combo && !fight.chained && !fight.nextOne && Math.random() < PHASES[phase].chainChance) {
        fight.nextOne = combo[Math.floor(Math.random() * combo.length)]
        fight.chained = true
    } else fight.chained = false
    if (fight.nextOne) fight.wait = 5 // tempo da animação voltar ao normal
}

function chooseAttack(fight) {
    const d = flatDist(fight.boss.location, fight.target.location)
    const options = []
    let total = 0
    for (const name in ATTACKS) {
        let weight = ATTACKS[name].weight?.(d, fight) ?? 0
        if (name === fight.latest) weight *= 0.25 // evita repetir
        if (weight > 0) options.push([name, total += weight])
    }
    const luck = Math.random() * total
    return options.find(([, limit]) => luck < limit)?.[0]
}

// Entre os ataques, corre se o alvo estiver longe
function chase({ boss, target, phase }) {
    if (mc.system.currentTick % 10 !== 0) return
    const farAway = target?.isValid() && target.dimension.id === boss.dimension.id && flatDist(boss.location, target.location) > FAR
    setSpeed(boss, PHASES[phase].speed * (farAway ? 1.6 : 1))
}

function update(fight) {
    const { boss } = fight
    if (isHeld(boss)) setSpeed(boss, 0) // continua atacando quem estiver perto
    if (isStunned(boss)) {
        if (fight.attack) finishAttack(fight)
        return setSpeed(boss, 0)
    }
    const phase = currentPhase(boss)
    if (phase > fight.phase) {
        fight.phase = phase
        fight.target = findTarget(boss) ?? fight.target ?? boss
        begin(fight, "rugido")
    }
    if (fight.phase > 1 && mc.system.currentTick % 12 === 0) effect(boss.dimension, "fox:sk_aura", boss.location, { tam: fight.phase - 0.8 })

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
        return
    }
    aimAt(fight)
    const name = fight.nextOne ?? chooseAttack(fight)
    if (name) begin(fight, name)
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
        boss, phase, dir: { x: 0, y: 0, z: 1 }, t: 0, wait: 40, bijuudamaReadyAt: 0, chained: false, damageTaken: 0,
        target: undefined, attack: undefined, latest: undefined, nextOne: undefined,
    })
    // se o mundo fechou no meio de um ataque, volta ao normal
    boss.setProperty("fox:ataque", "none")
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
    shakeCamera(deadEntity, 3, 2)
    sound(dim, "mob.enderdragon.death", pos, 5, 0.8)
    repeatEvery(30, t => {
        if (t % 5 !== 0) return
        const p = addVec(pos, { x: pickRandom(-6, 6), y: pickRandom(1, 20), z: pickRandom(-6, 6) })
        effect(dim, "fox:sk_areia", p, { tam: 2.5 })
        effect(dim, "fox:sk_nuvem", p, { tam: 3 })
    })
}, { entityTypes: [TYPE] })
