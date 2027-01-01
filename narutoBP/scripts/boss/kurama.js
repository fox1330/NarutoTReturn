import * as mc from "@minecraft/server"
import { addVec, effect, flatDirection, flatDist, groundBelow, hurt, pickRandom, repeatEvery, shakeCamera, sound, victims } from "./common.js"
import { BIJUUDAMA_TICKS, SPECIAL, bijuudamaStep, endBijuudama } from "./kuramaBijuudama.js"
import { WIND, WIND_TICKS, hasClearShot, windStep } from "./kuramaWind.js"
import { KURAMA } from "../ninja/jinchuuriki.js"
import { tune } from "../ninja/loadBalance.js"
import { isHeld, isStunned } from "../ninja/strength.js"

// Luta contra a Kurama. O JSON da entidade só cuida de achar o caminho e escolher alvo; aqui se decide a que distância ela fica,
// quando anda, corre ou recua, e qual golpe dá. Duas propriedades dizem ao resource pack o que animar:
// "fox:marcha" (parada, andar, correr, recuar) e "fox:ataque". A bijuudama fica em kuramaBijuudama.js e o tiro de vento, em kuramaWind.js.
// Exausta, ela pode ser presa pelas correntes do Kongou Fuusa (chainSealing.js), que usa as funções do fim do arquivo.

//-----------------CONFIGURAÇÃO------------------------//
const TYPE = "fox:kurama"
const DAMAGE = { claw: 20, stomp: 20 }
const RULES = { attacksFirst: 1 }
tune(["kurama_boss"], {
    attacks_first: [RULES, "attacksFirst", { max: 1, integer: true }],
    claw_damage: [DAMAGE, "claw"], stomp_damage: [DAMAGE, "stomp"],
})
// wait: ticks entre ataques. chainChance: chance de o próximo golpe vir logo em seguida
const PHASES = {
    1: { speed: 0.4, wait: 34, chainChance: 0.2 },
    2: { speed: 0.46, wait: 24, chainChance: 0.45 }, // abaixo de 60% de vida
    3: { speed: 0.52, wait: 15, chainChance: 0.6 }, // abaixo de 30% de vida
}
// Com pouca vida ela cai exausta em vez de morrer: é a hora das correntes. below e recover em % da vida
const EXHAUSTION = { enabled: 1, below: 10, ticks: 500, recover: 35, vulnerable: 0 }
tune(["kurama_boss"], {
    exhausted_instead_of_dying: [EXHAUSTION, "enabled", { max: 1, integer: true }], exhausted_below_health_percent: [EXHAUSTION, "below", { min: 1, max: 90 }],
    exhausted_seconds: [EXHAUSTION, "ticks", { min: 1, max: 600, x: 20 }], health_percent_when_she_gets_up: [EXHAUSTION, "recover", { min: 1, max: 100 }],
    can_be_hurt_while_exhausted: [EXHAUSTION, "vulnerable", { max: 1, integer: true }],
})
// Distâncias até o alvo, em blocos. Cada tipo de golpe tem a sua, medida na animação: a pata aberta passa a 21 blocos dela quando ataca
// parada e a 14 vindo da caminhada, e o braço varre tudo o que está antes disso. Por isso ela bate um pouco mais de perto do que a pata alcança.
const STAND = { min: 14, ideal: 18, max: 22 }, WALK = { min: 7.5, ideal: 11, max: 14 }
const RUN = { from: 27, until: 19, boost: 2.1 } // corre quando o alvo se afasta e só para já perto do alcance
const BACK_PUSH = 0.2, PATIENCE = 40 // PATIENCE: ticks recuando de quem não desgruda até ela golpear assim mesmo
// O pulo que abre a distância e já emenda um golpe; pulo e golpe juntos levam menos de 3 s. Ela sai do chão em takeoff e pousa em land.
// cooldown: ticks até poder pular de novo, por fase. dodge: chance de pular de lado antes de um golpe, mesmo já na distância certa
const JUMP = { lifetime: 17, takeoff: 5, land: 13, hop: 0.3, min: 6, max: 15, cooldown: { 1: 110, 2: 80, 3: 55 }, dodge: { 1: 0.25, 2: 0.4, 3: 0.5 } }
const FIGHT_RANGE = 64
const CALM_AFTER = 600 // ticks sem ninguém por perto até ela sossegar

const fights = new Map() // id do boss -> estado da luta

//-----------------AUXILIARES------------------------//
const up = (pos, y) => ({ x: pos.x, y: pos.y + y, z: pos.z })
const turnBetween = (from, to) => ((to - from) % 360 + 540) % 360 - 180

// Só escreve a propriedade quando ela muda
function show(fight, name, value) {
    if (fight.shown[name] === value) return
    const before = poseOf(fight)
    fight.shown[name] = value
    fight.boss.setProperty(name, value)
    if (before !== undefined && poseOf(fight) !== before) fight.settledAt = mc.system.currentTick + (BLENDS[before] ?? 8) + 2 // 2: a folga da rede
}
// O jogo só mistura duas animações por vez: trocar de novo antes de a mistura acabar faz o corpo saltar. Por isso toda troca espera a anterior.
// BLENDS: ticks que a saída de cada uma leva, iguais aos blend_transition de animation_controllers/kurama (os golpes levam 8)
const BLENDS = { parada: 6, andar: 6, correr: 7, caida: 12, pulo: 6, pulo_dir: 6, pulo_esq: 6 }
function poseOf({ shown }) {
    const attack = shown["fox:ataque"], gait = shown["fox:marcha"]
    if (attack === "exausta" || attack === "presa") return "caida"
    return attack !== "none" ? attack : gait === "recuar" ? "andar" : gait
}
const settled = fight => mc.system.currentTick >= fight.settledAt

/** Vira o corpo para o alvo, no máximo max graus por tick, e guarda a direção em fight.dir. Com 0, só segura a direção */
function turnToTarget(fight, max) {
    const { boss, target } = fight
    if (max > 0 && target?.isValid() && target.id !== boss.id && target.dimension.id === boss.dimension.id) {
        const to = flatDirection(boss.location, target.location), turn = turnBetween(fight.yaw, Math.atan2(-to.x, to.z) * 180 / Math.PI)
        fight.yaw += Math.max(-max, Math.min(max, turn))
    }
    const a = fight.yaw * Math.PI / 180
    fight.dir = { x: -Math.sin(a), y: 0, z: Math.cos(a) }
    boss.setRotation({ x: 0, y: turnBetween(0, fight.yaw) })
}
/** front: blocos à frente dela; side: para a direita; height: acima dos pés */
function bodyPoint({ boss, dir }, front, side, height) {
    const { x, y, z } = boss.location
    return { x: x + dir.x * front - dir.z * side, y: y + height, z: z + dir.z * front + dir.x * side }
}

const dust = (dim, pos, size) => {
    effect(dim, "fox:te_poeira", pos, { tam: size })
    effect(dim, "fox:te_pedras", pos, { tam: size * 0.6 })
}

/** Pancada no chão: acerta quem está perto do ponto e solta uma onda que se escapa pulando */
function slam(boss, center, { radius, damage, reach, hitTargets = new Set() }) {
    const { dimension: dim } = boss, perTick = 0.9
    for (const target of victims(boss, center, radius)) {
        if (hitTargets.has(target.id)) continue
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

/** A garra rasga o chão, e o rasgo segue em frente sozinho: escapa quem sai de lado */
function rift({ boss, dir }, from, damage) {
    const dim = boss.dimension, hitTargets = new Set(), way = { ...dir }
    let pos = from
    sound(dim, "item.trident.riptide_2", from, 4, 0.5)
    repeatEvery(18, t => {
        pos = groundBelow(dim, addVec(pos, way, 1.7))
        dust(dim, pos, 2.2)
        if (t % 2 === 0) effect(dim, "fox:ku_faisca", up(pos, 0.5), { tam: 3, dx: way.x * 0.4, dy: 1, dz: way.z * 0.4 })
        if (t % 4 === 0) sound(dim, "random.explode", pos, 1.5, 1.2)
        for (const target of victims(boss, up(pos, 1), 2.8)) {
            if (hitTargets.has(target.id)) continue
            hitTargets.add(target.id)
            hurt(boss, target, damage, way, 1.4, 0.7)
        }
    })
}

//-----------------ATAQUES------------------------//
// Por onde a pata passa na hora do golpe: [tick, à frente, para a direita, altura], tirado da própria animação.
// É essa linha que fere, então o braço e o acerto andam juntos. impact: o tick em que a garra toca o chão
const CLAWS = {
    parada1: { lifetime: 30, impact: 12, path: [[10, 17.7, -13.3, 9], [11, 24.3, 0.5, 4.3], [12, 23, 8.3, 1.7], [13, 21.9, 10.2, 0.7], [14, 20.7, 11.6, 0], [15, 19.2, 12.7, 0]] },
    parada2: { lifetime: 40, impact: 17, path: [[16, 20.7, 10, 5.5], [17, 22.8, -0.2, 1.5], [18, 21.9, -5.1, 1.4], [19, 19.7, -9.1, 1.7]], slams: true },
    andando1: { lifetime: 30, impact: 13, path: [[12, 10.7, -6.1, 0], [13, 14, 8.7, 0.5], [14, 14.6, 12.9, 6]] },
    andando2: { lifetime: 30, impact: 13, path: [[12, 10.7, 6.1, 0], [13, 14, -8.7, 0.5], [14, 14.6, -12.9, 6]] },
}
const PAW = 4.6 // raio da pata aberta

function clawStep(fight, t, { impact, path, slams }) {
    const { boss } = fight, dim = boss.dimension, aimUntil = impact - 8 // dali em diante a direção não muda: é a hora de sair da frente
    turnToTarget(fight, t < aimUntil ? 7 : 0)
    if (t === 2) sound(dim, "mob.ravager.roar", boss.location, 3, 0.8 + Math.random() * 0.2)
    const center = path.find(([tick]) => tick === impact)
    if (t === aimUntil) { // onde a garra vai cair
        fight.hitTargets = new Set()
        fight.latestPaw = undefined
        effect(dim, "fox:sk_aviso", up(groundBelow(dim, bodyPoint(fight, center[1], slams ? 0 : center[2] / 2, 2)), 0.15), { raio: slams ? 6 : 5, vida: 0.4 })
    }
    if (t === path[0][0] - 1) sound(dim, "item.trident.riptide_3", boss.location, 4, 0.55)

    const now = path.find(([tick]) => tick === t)
    if (now) {
        const paw = bodyPoint(fight, now[1], now[2], now[3]), before = fight.latestPaw ?? paw, steps = Math.max(1, Math.ceil(flatDist(before, paw) / 3))
        for (let i = 1; i <= steps; i++) { // entre um tick e outro ela atravessa vários blocos
            const spot = addVec(before, addVec(paw, before, -1), i / steps)
            effect(dim, "fox:te_poeira", spot, { tam: 1.8 })
            // perto do chão a pata inteira varre rente a ele; e o braço também pega quem está entre ela e a pata
            const low = spot.y - boss.location.y < 6 ? { ...spot, y: Math.min(spot.y, boss.location.y + 1.5) } : spot
            const arms = [-5, -10].map(back => addVec(low, flatDirection(boss.location, spot), back)).filter(arm => flatDist(arm, boss.location) > 3)
            for (const target of [low, ...arms].flatMap((point, i) => victims(boss, point, i ? PAW * 0.85 : PAW))) {
                if (fight.hitTargets.has(target.id)) continue
                fight.hitTargets.add(target.id)
                effect(dim, "fox:bj_clarao", up(target.location, 1), { tam: 1.4 })
                sound(dim, "random.explode", target.location, 2, 1.3)
                hurt(boss, target, slams ? DAMAGE.stomp : DAMAGE.claw, flatDirection(boss.location, target.location), 3, 0.5, true)
            }
        }
        fight.latestPaw = paw
    }
    if (t !== impact) return
    const spot = groundBelow(dim, bodyPoint(fight, center[1], slams ? 0 : center[2] / 2, 2))
    shakeCamera(boss, slams ? 1.9 : 1, slams ? 0.6 : 0.4)
    dust(dim, spot, slams ? 4 : 3)
    if (slams) slam(boss, spot, { radius: 6, damage: DAMAGE.stomp, reach: 20, hitTargets: fight.hitTargets })
    if (!slams && fight.phase > 1) rift(fight, spot, DAMAGE.claw * 0.6)
    if (slams && fight.phase === 3) rift(fight, spot, DAMAGE.stomp * 0.6)
}

//-----------------PULO------------------------//
const isJump = name => name in JUMPS
// Um dos dois golpes, sem repetir o último
const other = (a, b, latest) => latest === a ? b : latest === b ? a : Math.random() < 0.5 ? a : b
const clawAt = (d, latest) => d >= STAND.min ? other("parada1", "parada2", latest) : other("andando1", "andando2", latest)

/** Dá para pousar reach blocos adiante na direção way? Nada de parede no caminho nem de buraco no meio ou no fim */
function canJump({ boss }, way, reach) {
    const { dimension: dim, location } = boss
    if (dim.getBlockFromRay(up(location, 4), way, { maxDistance: reach + 3, includePassableBlocks: false, includeLiquidBlocks: false })) return false
    return [0.5, 1].every(part => Math.abs(groundBelow(dim, up(addVec(location, way, reach * part), 3)).y - location.y) <= 3.5)
}

/** Escolhe para onde pular de modo a cair perto de STAND.ideal do alvo. Devolve { name, spot }, ou undefined se não há espaço */
function planJump(fight, d) {
    const { boss, target } = fight, away = d > 0.5 ? flatDirection(target.location, boss.location) : { x: -fight.dir.x, y: 0, z: -fight.dir.z }
    // ângulos a partir de "para trás"; quem já está longe o bastante só pula de lado, dando a volta no alvo
    const sides = Math.random() < 0.5 ? [1, -1] : [-1, 1], angle = d >= STAND.min ? 105 : 65
    const options = sides.map(side => ({ name: side > 0 ? "pulo_dir" : "pulo_esq", turn: side * angle }))
    if (d < STAND.min) options.splice(d < WALK.min || Math.random() < 0.4 ? 0 : 1, 0, { name: "pulo", turn: 0 })
    for (const { name, turn } of options) {
        const a = turn * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
        const way = { x: away.x * c + away.z * s, y: 0, z: away.z * c - away.x * s } // de costas para o alvo, a direita dela fica deste lado
        const reach = Math.max(JUMP.min, Math.min(JUMP.max, Math.sqrt(Math.max(0, STAND.ideal ** 2 - (d * s) ** 2)) - d * c))
        if (canJump(fight, way, reach)) return { name, spot: addVec(boss.location, way, reach) }
    }
}

/** O pulo para trás que abre distância para o tiro de vento. De muito perto nem ele basta: aí vale o pulo comum */
function planRetreat(fight, d) {
    const { boss, target } = fight, reach = Math.min(WIND.reach, WIND.leap - d)
    if (reach < JUMP.min || d + reach < WIND.min + 2) return
    const way = flatDirection(target.location, boss.location)
    if (canJump(fight, way, reach)) return { name: "pulo", spot: addVec(boss.location, way, reach) }
}

function jumpStep(fight, t) {
    const { boss, jumpTo } = fight, dim = boss.dimension
    turnToTarget(fight, 6)
    if (t === 1) sound(dim, "mob.ravager.roar", boss.location, 2.5, 1.1)
    if (t === JUMP.takeoff) {
        for (const side of [-5, 5]) dust(dim, bodyPoint(fight, -4, side, 0.3), 3.2)
        sound(dim, "random.explode", boss.location, 2.5, 1.3)
        sound(dim, "item.trident.riptide_3", boss.location, 4, 0.6)
        shakeCamera(boss, 0.6, 0.25)
    }
    if (t >= JUMP.takeoff && t < JUMP.land && !isHeld(boss)) { // divide o que falta pelos ticks que restam, e assim chega na hora mesmo com atrito
        const left = JUMP.land - t, v = boss.getVelocity(), gap = addVec(jumpTo, boss.location, -1), speed = Math.min(2.6, Math.hypot(gap.x, gap.z) / left), way = flatDirection(boss.location, jumpTo)
        boss.applyImpulse({ x: way.x * speed - v.x, y: t === JUMP.takeoff ? JUMP.hop : 0, z: way.z * speed - v.z })
    }
    if (t !== JUMP.land) return
    boss.clearVelocity()
    for (const [front, side] of [[-4, 8], [-4, -8], [6, 9], [6, -9]]) dust(dim, groundBelow(dim, bodyPoint(fight, front, side, 2)), 3)
    effect(dim, "fox:ku_onda", up(boss.location, 0.3), { vel: 22, vida: 0.5 })
    sound(dim, "random.explode", boss.location, 3, 0.6)
    sound(dim, "mob.warden.dig", boss.location, 3, 0.7)
    shakeCamera(boss, 1.3, 0.4)
}
const JUMPS = Object.fromEntries(["pulo", "pulo_dir", "pulo_esq"].map(name => [name, { lifetime: JUMP.lifetime, step: jumpStep }]))

// step(fight, t) roda a cada tick; o ataque termina em lifetime
const ATTACKS = {
    ...JUMPS,
    ...Object.fromEntries(Object.entries(CLAWS).map(([name, claw]) => [name, { lifetime: claw.lifetime, step: (fight, t) => clawStep(fight, t, claw) }])),
    vento: { lifetime: WIND_TICKS, step: (fight, t) => windStep(fight, t, max => turnToTarget(fight, max)) },
    bijudama: { lifetime: BIJUUDAMA_TICKS, step: (fight, t) => bijuudamaStep(fight, t, max => turnToTarget(fight, max)) },
}

//-----------------CONTROLE DA LUTA------------------------//
function healthPart(boss) {
    const health = boss.getComponent("minecraft:health")
    return health.currentValue / health.effectiveMax * 100
}
// Na luta do portão do selo ela só vai até inner.below: as fases e a bijuudama são contadas até lá
const partLeft = ({ boss, inner }, below = inner?.below ?? 0) => (healthPart(boss) - below) / (100 - below) * 100
const currentPhase = fight => { const part = partLeft(fight); return part <= 30 ? 3 : part <= 60 ? 2 : 1 }

function setSpeed(fight, value) {
    const { boss } = fight
    boss.getComponent("minecraft:movement")?.setCurrentValue(isHeld(boss) || isStunned(boss) ? 0 : value)
}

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
    stop(fight)
    fight.attack = name
    fight.t = 0
    fight.yaw = fight.boss.getRotation().y
    if (name === "bijudama") fight.specialDone = true
    if (name === "vento") fight.windReadyAt = mc.system.currentTick + WIND.cooldown * WIND.rest[fight.phase]
    show(fight, "fox:ataque", name)
}

function finishAttack(fight) {
    const { attack, phase } = fight
    if (attack === "bijudama") {
        endBijuudama(fight)
        fight.specialReadyAt = mc.system.currentTick + SPECIAL.cooldown
    }
    if (!isJump(attack)) fight.latest = attack
    fight.attack = undefined
    show(fight, "fox:ataque", "none")
    // um golpe emendado não puxa um terceiro: sobra tempo para o jogador revidar
    fight.chained = !fight.chained && attack !== "bijudama" && Math.random() < PHASES[phase].chainChance
    fight.wait = attack === "bijudama" ? 50 : fight.chained ? 9 : PHASES[phase].wait // no mínimo, o tempo de a animação voltar ao normal
    fight.plan = Math.random() < 0.5 ? "walk" : "stand"
    fight.dodges = Math.random() < JUMP.dodge[phase]
    fight.retreats = Math.random() < WIND.retreat[phase]
}

function startJump(fight, { name, spot }) {
    fight.jumpTo = spot
    fight.jumpReadyAt = mc.system.currentTick + JUMP.cooldown[fight.phase]
    begin(fight, name)
}
const canShoot = (fight, d, min = WIND.min) => mc.system.currentTick >= fight.windReadyAt && d >= min && d <= WIND.max && hasClearShot(fight)
// Do pouso direto para o golpe, sem voltar à pose parada
function strikeAfterJump(fight) {
    const { boss, target, latest } = fight
    if (!target?.isValid() || target.dimension.id !== boss.dimension.id) return finishAttack(fight)
    const d = flatDist(boss.location, target.location)
    if (canShoot(fight, d, fight.retreats ? WIND.close : WIND.min)) return begin(fight, "vento")
    if (d > STAND.max + 4) return finishAttack(fight) // ele já fugiu para longe
    begin(fight, clawAt(d, latest))
}

//-----------------DISTÂNCIA------------------------//
function stop(fight) {
    fight.move = undefined
    fight.moveTicks = fight.stuck = 0
    fight.yaw = fight.boss.getRotation().y // continua de onde a caminhada a deixou virada
    setSpeed(fight, 0)
    show(fight, "fox:marcha", "parada")
}
function startMove(fight, move) {
    if (fight.move === move) return
    fight.move = move
    fight.moveTicks = fight.stuck = 0
    fight.yaw = fight.boss.getRotation().y
}

// Um passo para trás, sem tirar os olhos do alvo. Não recua para um buraco
function stepBack(fight) {
    const { boss, dir } = fight, behind = addVec(boss.location, dir, -7)
    turnToTarget(fight, 5)
    setSpeed(fight, 0)
    if (isHeld(boss) || Math.abs(groundBelow(boss.dimension, up(behind, 3)).y - boss.location.y) > 3.5) return
    boss.applyImpulse({ x: -dir.x * BACK_PUSH, y: 0, z: -dir.z * BACK_PUSH })
}

// Com o pulo pronto ela não gasta tempo recuando: encara o alvo até a hora de saltar
const waitsToJump = ({ wait, jumpReadyAt, noRoomUntil }) => wait > 0 && jumpReadyAt <= mc.system.currentTick + wait && mc.system.currentTick >= noRoomUntil

/** Mantém a distância hold até o alvo. needsWalk: o golpe planejado parte da caminhada, então ela tem de estar andando */
function keepDistance(fight, d, hold, needsWalk) {
    const { boss, phase } = fight
    if (!fight.move) {
        if (!settled(fight)) return turnToTarget(fight, 4)
        if (d > RUN.from) startMove(fight, "correr")
        else if (d > hold.max) startMove(fight, "andar")
        else if (d < hold.min && !waitsToJump(fight)) startMove(fight, "recuar")
        else if (needsWalk && d >= hold.min) startMove(fight, d > hold.ideal ? "andar" : "recuar")
        else {
            if (Math.abs(turnBetween(fight.yaw, boss.getRotation().y)) > 20) fight.yaw = boss.getRotation().y
            turnToTarget(fight, 4)
            return
        }
    } else if (fight.moveTicks >= 8 && settled(fight)) { // cada marcha dura um pouco, para ela não tremer entre uma e outra
        if (fight.move === "recuar" ? d >= hold.ideal - 1 : d <= hold.ideal) return stop(fight)
        if (fight.move === "correr" && d < RUN.until) {
            if (!needsWalk) return stop(fight)
            startMove(fight, "andar")
        }
        else if (fight.move === "andar" && d > RUN.from) startMove(fight, "correr")
    }
    fight.moveTicks++
    if (fight.move === "recuar") stepBack(fight)
    else if (fight.moveTicks % 5 === 1) setSpeed(fight, PHASES[phase].speed * (fight.move === "correr" ? RUN.boost : 1))
    // sem sair do lugar (parede, buraco), ela para de marchar
    const v = boss.getVelocity()
    fight.stuck = Math.hypot(v.x, v.z) < 0.03 ? fight.stuck + 1 : 0
    if (settled(fight)) show(fight, "fox:marcha", fight.stuck > 10 ? "parada" : fight.move)
}

/** Hora de pular? Perto demais, sempre que puder; na distância certa, às vezes, de lado ou para longe, de onde atira vento */
function chooseJump(fight, d) {
    const now = mc.system.currentTick, { move, phase } = fight
    if (!settled(fight) || now < fight.jumpReadyAt || now < fight.noRoomUntil || isHeld(fight.boss) || partLeft(fight) <= SPECIAL.below && now >= fight.specialReadyAt) return
    const retreat = fight.retreats && now >= fight.windReadyAt && d <= STAND.max && planRetreat(fight, d)
    if (retreat) return retreat
    const close = d < (fight.plan === "walk" ? WALK.min : STAND.min), dodges = !move && fight.dodges && d <= STAND.max
    if (!close && !dodges) return
    const plan = planJump(fight, d)
    if (!plan) fight.noRoomUntil = now + 40 // sem espaço, ela volta a recuar andando
    return plan
}

/** O golpe que cabe agora, ou undefined se ela ainda tem de se ajeitar */
function chooseAttack(fight, d) {
    const now = mc.system.currentTick, { move, moveTicks, latest } = fight
    if (!settled(fight)) return
    if (partLeft(fight) <= SPECIAL.below && now >= fight.specialReadyAt) return "bijudama"
    if (canShoot(fight, d)) return "vento" // longe, ela atira; enquanto o tiro não volta, corre atrás
    const walking = (move === "andar" || move === "recuar") && moveTicks >= 10
    if (walking && fight.plan === "walk" && d >= WALK.min && d <= WALK.ideal + 1.5) return other("andando1", "andando2", latest)
    if (!move && fight.plan === "stand" && d >= STAND.min && d <= STAND.max) return other("parada1", "parada2", latest)
    if (move === "recuar" && moveTicks > PATIENCE && d < WALK.min) return other("andando1", "andando2", latest) // quem corre colado nela não deixa a distância abrir
    if (fight.stuck < 30) return
    // encurralada, golpeia de onde está
    return d < STAND.min ? other("andando1", "andando2", latest) : "parada1"
}

// Passeando: a animação acompanha o que o corpo faz
function strollGait(fight) {
    if (mc.system.currentTick % 6 || !settled(fight)) return
    const v = fight.boss.getVelocity()
    show(fight, "fox:marcha", Math.hypot(v.x, v.z) > 0.03 ? "andar" : "parada")
}

function update(fight) {
    const { boss } = fight, now = mc.system.currentTick
    if (fight.bound) return holdStill(fight)
    if (fight.exhausted !== undefined) return rest(fight)
    if (now % 10 === 0) show(fight, "fox:selavel", canCollapse(fight))

    // A bijuudama vem antes da queda: por mais rápido que a vida caia, ela solta a última
    const owes = !fight.specialDone && SPECIAL.below > 0 && (partLeft(fight) <= SPECIAL.below || canCollapse(fight) && healthPart(boss) <= collapseAt(fight))
    if (owes && !fight.attack && settled(fight) && !isStunned(boss)) {
        fight.target = findTarget(boss)
        if (fight.target) {
            setAngry(fight, true)
            fight.phase = currentPhase(fight)
            return begin(fight, "bijudama")
        }
    }
    if ((fight.mustFall || canCollapse(fight) && healthPart(boss) <= collapseAt(fight)) && fight.attack !== "bijudama" && !isJump(fight.attack) && settled(fight) && !(owes && fight.target?.isValid())) return collapse(fight)

    if (!fight.angry) {
        strollGait(fight)
        if (now % 20 !== 0) return
        if (!RULES.attacksFirst && !fight.inner || !findTarget(boss)) return setSpeed(fight, 0.2)
        setAngry(fight, true)
        stop(fight)
    }
    if (isStunned(boss)) {
        if (fight.attack) finishAttack(fight)
        return stop(fight)
    }
    const phase = currentPhase(fight)
    if (phase > fight.phase && !fight.attack && settled(fight)) { // o golpe que já começou vai até o fim
        fight.phase = phase
        effect(boss.dimension, "fox:ku_onda", up(boss.location, 0.5), { vel: 30, vida: 0.9 }) // o chakra dela se solta, sem ela parar de lutar
        sound(boss.dimension, "mob.enderdragon.growl", boss.location, 6, 0.55)
        shakeCamera(boss, 1.2, 0.6)
    }
    if (fight.phase > 1 && now % 14 === 0) effect(boss.dimension, "fox:ku_aura", boss.location, { tam: fight.phase * 0.6 })

    if (fight.attack) {
        const attack = ATTACKS[fight.attack]
        if (fight.t % 10 === 0) setSpeed(fight, 0)
        attack.step(fight, fight.t)
        if (++fight.t >= attack.lifetime) isJump(fight.attack) ? strikeAfterJump(fight) : finishAttack(fight)
        return
    }
    fight.wait--
    if (now % 10 === 0 || !fight.target?.isValid()) fight.target = findTarget(boss)
    if (!fight.target || fight.target.dimension.id !== boss.dimension.id) {
        fight.target = undefined
        if (fight.move) stop(fight)
        if (++fight.alone >= CALM_AFTER) setAngry(fight, false)
        return
    }
    fight.alone = 0
    const d = flatDist(boss.location, fight.target.location), ready = fight.wait <= 0, jump = ready && chooseJump(fight, d)
    if (jump) return startJump(fight, jump)
    const name = ready && chooseAttack(fight, d)
    if (name) return begin(fight, name)
    const walks = ready && fight.plan === "walk"
    keepDistance(fight, d, walks ? WALK : STAND, walks)
}

//-----------------EXAUSTA------------------------//
// Só enquanto o mundo aceita mais um jinchuuriki dela; depois disso, ela morre como qualquer chefe
const canCollapse = ({ inner }) => !!inner || EXHAUSTION.enabled > 0 && KURAMA.hasRoom()
const collapseAt = ({ inner }) => inner?.below ?? EXHAUSTION.below

function holdStill(fight) {
    setSpeed(fight, 0)
    fight.boss.setRotation(fight.facing)
}

function collapse(fight) {
    const { boss } = fight, dim = boss.dimension, pos = boss.location
    if (fight.attack) finishAttack(fight)
    stop(fight)
    setAngry(fight, false)
    fight.exhausted = 0
    fight.mustFall = false
    fight.facing = boss.getRotation()
    show(fight, "fox:ataque", "exausta")
    boss.setProperty("fox:exausto", EXHAUSTION.vulnerable < 1)
    fight.inner?.onWeak()
    shakeCamera(boss, 1.6, 1.2)
    sound(dim, "mob.ravager.stun", pos, 5, 0.45)
    mc.system.runTimeout(() => { // o corpo dela chega ao chão
        if (!boss.isValid()) return
        for (let i = 0; i < 8; i++) dust(dim, addVec(pos, { x: Math.cos(i * 0.785) * 8, y: 0.3, z: Math.sin(i * 0.785) * 8 }), 4)
        sound(dim, "random.explode", pos, 3, 0.5)
        shakeCamera(boss, 1.4, 0.5)
    }, 12)
}

function getUp(fight) {
    const { boss } = fight, health = boss.getComponent("minecraft:health")
    fight.exhausted = fight.bound = undefined
    boss.setProperty("fox:exausto", false)
    boss.setProperty("fox:selo", 0)
    health.setCurrentValue(Math.max(health.currentValue, health.effectiveMax * EXHAUSTION.recover / 100))
    fight.phase = currentPhase(fight)
    fight.specialDone = partLeft(fight) <= SPECIAL.below // recuperada, ela volta a ter a bijuudama guardada
    fight.target = findTarget(boss)
    setAngry(fight, true)
    fight.wait = 30
    stop(fight)
    show(fight, "fox:ataque", "none")
    sound(boss.dimension, "mob.ravager.roar", boss.location, 5, 0.5)
}

function rest(fight) {
    const { boss } = fight, t = fight.exhausted
    holdStill(fight)
    if (t % 40 === 10) {
        const head = flatDirection({ x: 0, y: 0, z: 0 }, boss.getViewDirection())
        effect(boss.dimension, "fox:te_poeira", up(addVec(boss.location, head, 17), 0.6), { tam: 2 }) // a respiração levanta poeira
        sound(boss.dimension, "mob.ravager.stun", boss.location, 2, 0.4)
    }
    if (++fight.exhausted >= EXHAUSTION.ticks && !fight.inner) getUp(fight)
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
    show(fight, "fox:ataque", "presa")
}
/** part (0 a 1): quanto as correntes estão vencendo; muda a pose dela */
export const pullKurama = (boss, part) => { if (boss.isValid()) boss.setProperty("fox:forca", Math.max(0, Math.min(1, part))) }
/** part (0 a 1): quanto dela já virou chakra */
export const dissolveKurama = (boss, part) => { if (boss.isValid()) boss.setProperty("fox:selo", part) }
/** As correntes arrebentam e ela se levanta */
export function breakFree(boss) {
    const fight = fights.get(boss.id)
    if (fight?.bound && boss.isValid()) getUp(fight)
}
/** A luta dentro do portão do selo (ninja/kuramaTrial.js): ela ataca sempre e, com below % da vida, cai e fica caída. onWeak: chamado nessa hora */
export function fightInside(boss, below, onWeak) {
    register(boss)
    const fight = fights.get(boss.id)
    fight.inner = { below, onWeak }
    fight.wait = 60
    fight.phase = 1
    show(fight, "fox:selavel", true)
}
/** Selada: some sem morrer */
export function takeKurama(boss) {
    const fight = fights.get(boss.id)
    if (fight) endBijuudama(fight)
    fights.delete(boss.id)
    if (boss.isValid()) boss.remove()
}

// Enviado pelo damage_sensor do entities/kurama/kurama.json, que barra o golpe que a mataria
mc.system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    const fight = id === "fox:kurama_golpe_final" && sourceEntity && fights.get(sourceEntity.id)
    // com a bijuudama a caminho, ou ainda por vir, quem decide a hora da queda é o update
    if (fight?.specialDone && fight.attack !== "bijudama" && fight.exhausted === undefined && !fight.bound) fight.mustFall = true // quem a derruba é o update, na hora em que a pose permite
})

//-----------------REGISTRO------------------------//
function register(boss) {
    if (fights.has(boss.id)) return
    const fight = {
        boss, phase: 1, inner: undefined, dir: { x: 0, y: 0, z: 1 }, yaw: boss.getRotation().y, t: 0, wait: 40, alone: 0, angry: undefined, target: undefined, shown: {}, settledAt: 0,
        attack: undefined, latest: undefined, plan: "stand", chained: false, specialDone: false, specialReadyAt: 0,
        jumpTo: undefined, jumpReadyAt: 0, noRoomUntil: 0, dodges: false, windReadyAt: 0, retreats: false,
        move: undefined, moveTicks: 0, stuck: 0, exhausted: undefined, bound: undefined,
    }
    fight.phase = currentPhase(fight)
    fights.set(boss.id, fight)
    // se o mundo fechou no meio de um ataque ou do selamento, volta ao normal
    show(fight, "fox:ataque", "none")
    show(fight, "fox:marcha", "parada")
    show(fight, "fox:selavel", canCollapse(fight))
    boss.setProperty("fox:carga", 0)
    boss.setProperty("fox:exausto", false)
    boss.setProperty("fox:selo", 0)
    setAngry(fight, false)
}

mc.system.runInterval(() => {
    if (mc.system.currentTick % 40 === 0) {
        const dimensions = new Set(mc.world.getAllPlayers().map(player => player.dimension))
        for (const dim of dimensions) for (const boss of dim.getEntities({ type: TYPE })) register(boss)
    }
    for (const [id, fight] of fights) {
        if (!fight.boss.isValid()) {
            endBijuudama(fight)
            fights.delete(id)
            continue
        }
        try {
            update(fight)
        } catch (error) {
            console.error(`[kurama] error in ${fight.attack}: ${error}`)
            endBijuudama(fight)
            fights.delete(id) // é registrada de novo em até 2 segundos
        }
    }
})

mc.world.afterEvents.entityHurt.subscribe(({ hurtEntity }) => {
    const fight = fights.get(hurtEntity.id)
    if (!fight) return
    if (!fight.angry && fight.exhausted === undefined && !fight.bound) setAngry(fight, true)
}, { entityTypes: [TYPE] })

mc.world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    const fight = fights.get(deadEntity.id)
    if (fight) endBijuudama(fight)
    fights.delete(deadEntity.id)
    if (!deadEntity.isValid()) return
    const { dimension: dim, location: pos } = deadEntity
    shakeCamera(deadEntity, 3, 2)
    sound(dim, "mob.enderdragon.death", pos, 5, 0.8)
    repeatEvery(30, t => {
        if (t % 3 === 0) effect(dim, "fox:ku_vortice", addVec(pos, { x: pickRandom(-5, 5), y: pickRandom(0, 12), z: pickRandom(-5, 5) }), { tam: 4 })
    })
}, { entityTypes: [TYPE] })
