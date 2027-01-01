import * as mc from "@minecraft/server"
import { addVec, canHurt, distanceBetween, effect, groundAt, hurt, mountOf, normalize, register, shakeCamera, shove, sound, spendMore, startUseCooldown, up, yawOf, frontOf } from "./elements/base.js"
import { burst } from "./elements/sandWave.js"
import { GROUP, needsMode } from "./shukakuSkills.js"
import { chakraLeft, rechargeBlocked } from "../chakra.js"
import { revertForm } from "../ninja/forms.js"
import { lockMovement } from "../ninja/inputLock.js"
import { canUseShukakuMode } from "../ninja/jinchuuriki.js"
import { addLifeSource } from "../ninja/lifeShare.js"
import { setRising } from "../ninja/rising.js"
import { isShielded, lowerShield, raiseShield } from "../ninja/shield.js"
import { enterBody, inShukaku, leaveBody, shukakuBody } from "../ninja/shukakuBody.js"
import { PATHS, SEAT } from "../ninja/shukakuBodyPaths.js"
import { setBody } from "../ninja/strength.js"
import { fail, msg, t as text } from "../ninja/text.js"

// Tanuki Neiri no Jutsu: o jogador dorme, e o Shukaku se ergue do chão embaixo dele e assume o controle por um tempo.
// Ao se erguer, ele leva a areia do modo Shukaku: o jogador fica destransformado na cabeça dele, e continua assim quando acaba.
// O corpo é a entidade fox:shukaku_tanuki, montada no alto da cabeça. Nas animações dela (rp/animations/shukaku/shukaku_tanuki)
// a cabeça fica parada no lugar do assento; só ao surgir e ao sumir ela se mexe, e aí o jogador é levado pelo caminho de PATHS.

//-----------------CONFIGURAÇÃO------------------------//
const TYPE = "fox:shukaku_tanuki", MODE = "smode", MONSTERS = new Set(["fox:shukaku", "fox:kurama"])
const BODY = { life: 400, ticks: 800, perSecond: 0, head: 10 } // head: quanto custa um golpe do jogo que acertaria quem dorme
const CLAW = { damage: 12, knockback: 3, width: 5, ticks: 24 }
const ALONE = { enabled: 1, every: 46, range: 24 } // ataca sozinho quem está perto e na frente
const SETTINGS = {
    duration_seconds: [BODY, "ticks", { min: 5, max: 600, x: 20 }], shukaku_health: [BODY, "life", { min: 1 }], chakra_per_second: [BODY, "perSecond"], health_lost_per_head_hit: [BODY, "head"],
    claw_damage: [CLAW, "damage"], claw_knockback: [CLAW, "knockback", { max: 20 }],
    attacks_on_its_own: [ALONE, "enabled", { max: 1, integer: true }], own_attack_every_seconds: [ALONE, "every", { min: 1.3, max: 60, x: 20 }], own_attack_range: [ALONE, "range", { min: 5, max: 40 }],
}
const ROOM = 30 // blocos livres para cima
const RISE = 100, FALL = 38 // ticks das animações erguer e desfazer
const SHED = 22 // tick em que a areia sai do corpo do jogador, e ele volta ao normal
const LIFT = 27 // tick em que os braços furam o chão, e o jogador começa a subir com a cabeça
const HEAD = { front: SEAT[0], up: SEAT[2] - 0.7 } // um pouco afundado: ele sai da areia da cintura para cima

const isAlive = player => player.isValid() && player.getComponent("minecraft:health").currentValue > 0
const stateOf = entity => { for (const state of states) if (state.entity?.id === entity.id) return state }
/** @type {Set<any>} */
const states = new Set()


/** Um ponto do corpo em blocos: [frente, esquerda, altura] */
function bodyPoint({ where, front }, [ahead, left, height]) {
    return { x: where.x + front.x * ahead + front.z * left, y: where.y + height, z: where.z + front.z * ahead - front.x * left }
}
function pathPoint(name, t) {
    const path = PATHS[name], i = Math.max(0, Math.min(path.length - 1, t / 2)), a = path[Math.floor(i)], b = path[Math.ceil(i)]
    return a.map((v, k) => v + (b[k] - v) * (i % 1))
}
// A cabeça dele segue o olhar do jogador: fox:olhar_x e fox:olhar_y vão para v.olhar_* em rp/entity/shukaku/shukaku_tanuki.json,
// com os mesmos limites. Ela gira em volta do assento, para o jogador não sair do lugar.
const LOOK = { yaw: 60, pitch: 30 }
const clamp = (v, limit) => Math.max(-limit, Math.min(limit, v))
const around = angle => ((angle % 360) + 540) % 360 - 180 // de -180 a 180
function look({ player, entity, shown }) {
    const view = player.getViewDirection(), pitch = -Math.asin(clamp(view.y, 1)) * 180 / Math.PI
    const yaw = Math.hypot(view.x, view.z) < 0.01 ? shown.yaw : Math.atan2(-view.x, view.z) * 180 / Math.PI
    if (Math.abs(pitch - shown.pitch) > 0.4) entity.setProperty("fox:olhar_x", shown.pitch = clamp(pitch, 90))
    if (Math.abs(around(yaw - shown.yaw)) > 0.4) entity.setProperty("fox:olhar_y", shown.yaw = clamp(yaw, 180))
}
/** Onde está um ponto da cabeça, com ela virada para o olhar */
function turned({ entity, shown }, [ahead, left, height]) {
    const a = clamp(shown.pitch, LOOK.pitch) * Math.PI / 180, b = clamp(around(shown.yaw - entity.getRotation().y), LOOK.yaw) * Math.PI / 180
    const x = ahead - SEAT[0], y = height - SEAT[2], forward = x * Math.cos(a) + y * Math.sin(a)
    return [SEAT[0] + forward * Math.cos(b) + left * Math.sin(b), left * Math.cos(b) - forward * Math.sin(b), SEAT[2] + y * Math.cos(a) - x * Math.sin(a)]
}
const headSpot = state => bodyPoint(state, [HEAD.front, 0, HEAD.up])

//-----------------A CÂMERA------------------------//
// Começa no rosto de quem dorme, abre para mostrar o Shukaku saindo do chão e termina no jogador, na cabeça dele
function film(state, t) {
    const { player, feet, front } = state, side = { x: -front.z, y: 0, z: front.x }, head = up(addVec(feet, front, HEAD.front - state.back), HEAD.up + 1)
    const shot = { // [à frente, ao lado, altura], a partir de onde o jogador estava; para onde olha; e em quantos segundos chega
        0: [[3.6, 1.5, 1.6], up(feet, 1.1)],
        16: [[33, 15, 5], up(addVec(feet, front, 3), 8), 1],
        44: [[36, -16, 17], up(addVec(feet, front, 2), 13), 1.9],
        84: [undefined, head, 1],
    }[t]
    if (!shot) return
    const [offset, target, seconds] = shot, goal = offset ? up(addVec(addVec(feet, front, offset[0]), side, offset[1]), offset[2]) : up(addVec(addVec(head, front, 8), side, 3.5), 2.6)
    // uma parede no caminho encurta a distância
    const dir = normalize(addVec(goal, target, -1)), total = distanceBetween(goal, target)
    const wall = player.dimension.getBlockFromRay(target, dir, { maxDistance: total, includePassableBlocks: false })
    const location = wall ? addVec(target, dir, Math.max(2, distanceBetween(target, wall.block.location) - 1.5)) : goal
    try {
        player.camera.setCamera("minecraft:free", { location, facingLocation: target, ...(seconds && { easeOptions: { easeTime: seconds, easeType: mc.EasingType.InOutSine } }) })
    } catch { } // sem a câmera, a transformação continua normal
}
const clearCamera = player => { try { player.camera.clear() } catch { } }

//-----------------ERGUER E DESFAZER------------------------//
function* rise(state) {
    const { player, feet, front, entity } = state, dim = entity.dimension, side = { x: -front.z, y: 0, z: front.x }
    for (let t = 0; t <= RISE; t++) {
        if (!ongoing(state)) return
        state.where = { ...entity.location }
        entity.setRotation({ x: 0, y: state.yaw })
        film(state, t)
        lockMovement(player, 3)
        const [ahead, , height] = pathPoint("erguer", t), head = bodyPoint(state, [ahead, 0, height])
        const ground = { ...state.where, y: state.where.y + 0.2 }
        if (t === 3) player.playAnimation("animation.jutsu.neiri", { blendOutTime: 0.3, stopExpression: "q.is_riding || (q.has_property('fox:protegido') ? !q.property('fox:protegido') : 1.0)" })
        if (t < LIFT) { // ele dorme, e a areia se junta em volta, cada vez mais longe
            const k = t / LIFT
            if (t % 2 === 0) burst(dim, up(feet, 0.1), 1 + k * 5, [["rodeia", 0.9], ["sobe", 0.8]])
            if (t % 4 === 0) burst(dim, up(feet, 0.1), 1 + k * 3, [["vortice", 1], ["vortice_nuvem", 0.9]])
            if (t % 5 === 0) sound(dim, "dig.sand", feet, 2 + k * 3, 0.7 - k * 0.3)
            if (t === 0) sound(dim, "mob.warden.heartbeat", feet, 3, 0.6)
            if (t === 14) {
                sound(dim, "mob.warden.dig", feet, 5, 0.5)
                shakeCamera(player, 0.5, 0.7)
            }
        } else if (height > -0.5) player.teleport(up(t < 40 ? addVec(feet, addVec(head, feet, -1), (t - LIFT) / 13) : head, -0.6))
        if (t === SHED) { // a areia do modo sai dele para formar o corpo
            state.shed = true
            revertForm(player)
            burst(dim, up(feet, 1), 1.3, [["nuvem", 1.4], ["graos", 1.4], ["fitas", 1.2]])
            burst(dim, up(feet, 0.1), 2.5, [["coroa", 1], ["onda", 1.2]])
        }
        if (t === LIFT) for (const s of [-1, 1]) { // os braços furam o chão
            const hole = addVec(addVec(ground, front, 4), side, 12 * s)
            burst(dim, hole, 4, [["jorro", 2], ["coroa", 1.1], ["torroes", 1.2], ["nuvem", 1.5], ["graos", 1.5]])
            sound(dim, "random.explode", hole, 4, 0.6)
        }
        if (t === LIFT) shakeCamera(player, 1.2, 0.5)
        if (t === 37) { // as mãos batem no chão, e o corpo começa a sair
            const hands = addVec(ground, front, 20)
            burst(dim, hands, 6, [["coroa", 1.4], ["nuvem", 1.6], ["torroes", 1]])
            burst(dim, ground, 8, [["onda", 2.4], ["anel", 2.4], ["coroa", 1.2]])
            sound(dim, "random.explode", hands, 6, 0.45)
            sound(dim, "mob.ravager.roar", ground, 4, 0.5)
            shakeCamera(player, 2, 0.6)
        }
        if (t > 37 && t < 68) { // a areia escorre dele enquanto se empurra para fora
            if (t % 3 === 0) burst(dim, ground, 9, [["sobe", 1], ["coroa", 0.7]])
            if (t % 4 === 0) burst(dim, addVec(ground, { x: 0, y: 1, z: 0 }, Math.max(4, height * 0.7)), 5, [["cortina", 1.6], ["graos", 0.9]])
            if (t % 5 === 0) {
                sound(dim, "dig.sand", ground, 6, 0.4)
                shakeCamera(player, 0.8, 0.3)
            }
        }
        if (t === 52) entity.setProperty("fox:areia", 0.45)
        if (t === 68) { // de pé: a areia endurece no corpo inteiro
            entity.setProperty("fox:areia", 0)
            burst(dim, up(ground, 12), 7, [["nuvem", 1.6], ["fitas", 1.5], ["graos", 1.5]])
            burst(dim, ground, 10, [["onda", 2.6], ["anel", 2.6], ["poeira", 1.6]])
        }
        if (t === 74) { // ruge de braços abertos
            sound(dim, "mob.enderdragon.growl", head, 7, 0.55)
            sound(dim, "mob.warden.roar", head, 6, 0.6)
            shakeCamera(player, 2.2, 1)
        }
        if (t >= 74 && t <= 90 && t % 4 === 2) {
            burst(dim, ground, 11, [["anel", 2.5], ["onda", 2.2]])
            burst(dim, addVec(up(head, -5), front, 5), 4, [["nuvem", 1.6], ["fitas", 1.5], ["graos", 1.6]]) // o rugido espalha a areia do rosto
        }
        if (t === RISE - 6) entity.triggerEvent("fox:assento")
        if (t < RISE) yield 1
    }
    entity.setProperty("fox:ataque", "none")
    entity.triggerEvent("fox:andar")
    player.setProperty("fox:em_pe", true)
    setRising(player.id, false)
    state.awake = true
    state.since = mc.system.currentTick
    player.onScreenDisplay.setActionBar(msg("§6", text("shukaku.awake"), " §8| §f", text("shukaku.wake_hint")))
}

// O corpo afunda e volta a ser areia, e a cabeça leva o jogador até o chão
function* collapse(state) {
    const { player, entity } = state, dim = entity.dimension
    state.awake = false
    state.where = { ...entity.location }
    state.front = frontAt(entity.getRotation().y)
    entity.triggerEvent("fox:parar")
    entity.clearVelocity()
    entity.setProperty("fox:ataque", "desfazer")
    entity.setProperty("fox:areia", 1)
    setRising(player.id, true)
    try { entity.getComponent("minecraft:rideable")?.ejectRider(player) } catch { }
    sound(dim, "mob.warden.death", state.where, 4, 0.7)
    for (let t = 0; t <= FALL && entity.isValid() && isAlive(player) && player.dimension.id === dim.id; t++) {
        lockMovement(player, 3)
        const [ahead, left, height] = pathPoint("desfazer", t), head = bodyPoint(state, [ahead, left, height - 0.7]), floor = groundAt(dim, { ...head, y: Math.max(head.y, state.where.y) }, 4, 30) ?? state.where.y
        player.teleport({ ...head, y: Math.max(floor, head.y) })
        if (t % 3 === 0) burst(dim, bodyPoint(state, [4, 0, Math.max(2, height * 0.6)]), 6, [["cortina", 1.5], ["nuvem", 1], ["graos", 1]])
        if (t > 10 && t % 4 === 0) burst(dim, up(state.where, 0.3), 10, [["coroa", 1], ["poeira", 1.3]])
        if (t % 5 === 0) sound(dim, "dig.sand", state.where, 6, 0.45)
        if (t === 12) shakeCamera(player, 1.4, 1)
        yield 1
    }
    burst(dim, up(state.where, 0.3), 9, [["onda", 2.6], ["nuvem", 1.6], ["poeira", 1.6]])
    state.landed = true
}
const frontAt = yaw => ({ x: -Math.sin(yaw * Math.PI / 180), y: 0, z: Math.cos(yaw * Math.PI / 180) })

/** Ainda dá para continuar: o Shukaku ainda é dele, o corpo está inteiro e todos no mesmo mundo */
const ongoing = ({ player, entity, shed }) => entity.isValid() && player.dimension.id === entity.dimension.id && canUseShukakuMode(player) && (shed || player.getProperty("fox:modes") === MODE)

//-----------------NO CONTROLE------------------------//
function stayMounted(state) {
    const { player, entity } = state
    if (mountOf(player) === entity.id) {
        // o jogo pode multiplicar a altura do assento pela escala da entidade; nesse caso, usa o assento já dividido
        if (++state.mounted === 5 && !state.seatChecked) {
            state.seatChecked = true
            if (player.location.y - entity.location.y > HEAD.up * 2) {
                entity.triggerEvent("fox:assento_escalado")
                state.mounted = 0
            }
        }
        // a pose de quem dorme é reenviada para quem chegou depois
        if (state.mounted === 3 || state.mounted % 100 === 0) player.playAnimation("animation.jutsu.dormindo", { blendOutTime: 0.2, stopExpression: "q.has_property('fox:protegido') ? !q.property('fox:protegido') : 1.0" })
        return
    }
    state.mounted = 0
    // agachar tira do assento, e o jogo não deixa impedir: ele espera no mesmo lugar até soltar
    player.teleport(headSpot(state))
    if (!player.isSneaking) entity.getComponent("minecraft:rideable")?.addRider(player)
}

function startAction(state, name, ticks) {
    state.action = { name, ticks, start: mc.system.currentTick, struck: new Set() }
    state.lastAction = mc.system.currentTick
    state.entity.setProperty("fox:ataque", name)
}

// A garra varre o caminho da mão na animação, e acerta cada um uma vez
function claw(state, t) {
    const { player, entity, action } = state, dim = entity.dimension, base = state.where
    if (t === 7) sound(dim, "item.trident.riptide_3", base, 4, 0.6)
    if (t < 9 || t > 13) return
    const before = bodyPoint(state, pathPoint(action.name, t - 1)), hand = bodyPoint(state, pathPoint(action.name, t))
    effect(dim, "fox:sk_traco", hand, 1.8)
    if (t === 12) {
        const floor = { ...hand, y: (groundAt(dim, { ...hand, y: base.y }, 6, 8) ?? base.y) + 0.4 }
        burst(dim, floor, 4, [["coroa", 1.2], ["nuvem", 1.2], ["torroes", 1], ["graos", 1.2]])
        sound(dim, "random.explode", floor, 3, 0.8)
        shakeCamera(player, 0.9, 0.3)
    }
    for (const target of dim.getEntities({ location: base, maxDistance: 36 })) {
        if (action.struck.has(target.id) || !canHurt(target, player) || target.location.y > hand.y + 7 || target.location.y < base.y - 8) continue
        const hit = [0.3, 0.65, 1].some(k => {
            const tip = addVec(before, addVec(hand, before, -1), k), root = addVec(base, addVec(tip, base, -1), 0.3), arm = { x: tip.x - root.x, z: tip.z - root.z }
            const dx = target.location.x - root.x, dz = target.location.z - root.z, along = Math.max(0, Math.min(1, (dx * arm.x + dz * arm.z) / (arm.x * arm.x + arm.z * arm.z || 1)))
            return Math.hypot(dx - arm.x * along, dz - arm.z * along) <= CLAW.width
        })
        if (!hit) continue
        action.struck.add(target.id)
        hurt(player, target, CLAW.damage, "shukaku_garra")
        shove(target, normalize({ x: target.location.x - base.x, y: 0, z: target.location.z - base.z }), CLAW.knockback, 0.6)
    }
}

// Ele também ataca por conta própria: monstros, outras bijuus e quem o feriu há pouco, se estiverem na frente
function pickPrey(state) {
    const { player, entity } = state, dim = entity.dimension, now = mc.system.currentTick
    const monsters = new Set(dim.getEntities({ location: state.where, maxDistance: ALONE.range, families: ["monster"] }).map(({ id }) => id))
    let best, far = ALONE.range
    for (const target of dim.getEntities({ location: state.where, maxDistance: ALONE.range })) {
        if (!canHurt(target, player) || !(monsters.has(target.id) || MONSTERS.has(target.typeId) || (state.foes.get(target.id) ?? 0) > now)) continue
        const dx = target.location.x - state.where.x, dz = target.location.z - state.where.z, d = Math.hypot(dx, dz)
        if (d >= far || dx * state.front.x + dz * state.front.z < d * 0.35) continue
        far = d
        best = { left: dx * state.front.z - dz * state.front.x > 0 }
    }
    return best
}

function control(state) {
    const { player, entity } = state, now = mc.system.currentTick, dim = entity.dimension
    const before = state.where
    state.where = { ...entity.location }
    state.front = frontAt(entity.getRotation().y)
    stayMounted(state)
    look(state)
    rechargeBlocked.add(player.id) // agachar aqui é só para sair do assento
    if (BODY.perSecond > 0) spendMore(player, BODY.perSecond / 20)

    const { action } = state
    if (action) {
        const t = now - action.start
        if (action.name.startsWith("garra")) claw(state, t)
        if (t >= action.ticks) {
            entity.setProperty("fox:ataque", "none")
            state.action = undefined
        }
    } else if (state.swing || (ALONE.enabled && now - state.lastAction >= ALONE.every && now % 5 === 0)) {
        const prey = pickPrey(state)
        if (state.swing || prey) {
            state.left = prey ? prey.left : !state.left
            startAction(state, state.left ? "garra_esq" : "garra_dir", CLAW.ticks)
            sound(dim, "mob.ravager.roar", state.where, 3, 0.7)
        }
    }
    state.swing = false

    state.walked += Math.hypot(state.where.x - before.x, state.where.z - before.z)
    if (state.walked > 5) { // um passo
        state.walked = 0
        burst(dim, up(addVec(state.where, state.front, 6), 0.3), 3, [["poeira", 1.4], ["coroa", 0.6]])
        sound(dim, "mob.ravager.step", state.where, 5, 0.45)
        shakeCamera(player, 0.25, 0.2)
    }
    if (now % 20 === 0) showLife(state)
}

function showLife({ player, life, since }) {
    const part = life / BODY.life, filled = Math.ceil(part * 20), color = part > 0.5 ? "§6" : part > 0.25 ? "§e" : "§c"
    player.onScreenDisplay.setActionBar(msg(`§fShukaku ${color}${"|".repeat(filled)}§8${"|".repeat(20 - filled)} §7${Math.max(0, Math.ceil((BODY.ticks - (mc.system.currentTick - since)) / 20))} s`))
}

//-----------------O JUTSU------------------------//
register({
    item: "shukaku_neiri", tuneAt: [...GROUP, "Tanuki Neiri no Jutsu"], inBody: true, settings: SETTINGS,
    cost: 150, cooldown: 120, noSeals: true, ownCooldown: true,
    takeOver(player) { // usar de novo acorda. O botão segurado repete o uso: só o aperto novo conta
        const state = shukakuBody(player)?.state
        if (!state) return false
        const repeated = mc.system.currentTick - state.lastUse < 8
        state.lastUse = mc.system.currentTick
        if (!repeated) shukakuBody(player).wake()
        return true
    },
    prepare(player) {
        const error = needsMode(player)
        if (error) return error
        if (player.getComponent("minecraft:riding")) return fail("shukaku_riding")
        const dim = player.dimension, front = frontOf(player), back = pathPoint("erguer", LIFT + 2)[0], base = addVec(player.location, front, -back)
        // o lugar dele e a cabeça precisam de céu livre, e o chão de trás não pode ser um buraco nem um barranco
        const y = groundAt(dim, base, 6, 8), covered = from => dim.getBlockFromRay(up(from, 2), { x: 0, y: 1, z: 0 }, { maxDistance: ROOM, includePassableBlocks: false })
        if (y === undefined || !player.isOnGround || covered(player.location) || covered({ ...base, y: Math.max(y, base.y) })) return fail("shukaku_room")
        return { front, back, base: { ...base, y } }
    },
    *execute(player, { front, back, base }) {
        const dim = player.dimension, { id } = player, yaw = yawOf(front), now = mc.system.currentTick
        const entity = dim.spawnEntity(TYPE, base)
        const state = {
            player, entity, front, back, yaw, feet: { ...player.location }, where: { ...base }, life: BODY.life, foes: new Map(), since: now, lastUse: now, lastAction: now,
            awake: false, wake: false, swing: false, left: false, mounted: 0, seatChecked: false, walked: 0, landed: false, action: undefined,
            shed: false, shown: { yaw: clamp(around(yaw), 180), pitch: 0 }, // shown: o olhar que já foi para a entidade
        }
        const onHit = (damage, attacker) => hurtBody(state, damage || BODY.head, attacker)
        states.add(state)
        enterBody(player, {
            state, entity,
            busy: () => !state.awake || !!state.action && !state.action.name.startsWith("garra"),
            act: (name, ticks) => startAction(state, name, ticks),
            point: (name, t) => bodyPoint(state, name === "renkuudan" ? turned(state, pathPoint(name, t)) : pathPoint(name, t)), // este sai da boca
            wake: () => { if (state.awake) state.wake = true },
            front: () => state.front,
        })
        try {
            entity.setRotation({ x: 0, y: yaw })
            entity.setProperty("fox:ataque", "erguer")
            entity.setProperty("fox:areia", 1)
            entity.setProperty("fox:olhar_y", state.shown.yaw)
            setRising(id, true)
            raiseShield(player, onHit)
            yield* rise(state)
            while (state.awake && ongoing(state)) {
                if (state.wake || mc.system.currentTick - state.since >= BODY.ticks || state.life <= 0 || (BODY.perSecond > 0 && chakraLeft(player) <= 0)) break
                if (mc.system.currentTick - state.since === 14) clearCamera(player)
                if (!isShielded(player)) raiseShield(player, onHit)
                control(state)
                yield 1
            }
            clearCamera(player)
            if (!entity.isValid() || player.dimension.id !== entity.dimension.id) return
            if (state.life <= 0) player.onScreenDisplay.setActionBar(msg("§c", text("shukaku.broke")))
            yield* collapse(state)
        } finally {
            states.delete(state)
            leaveBody(id)
            setRising(id, false)
            rechargeBlocked.delete(id)
            lowerShield(player, onHit)
            startUseCooldown(player, "shukaku_neiri", this.cooldown)
            if (entity.isValid()) {
                if (!state.landed) burst(entity.dimension, up(entity.location, 8), 7, [["nuvem", 2], ["graos", 2], ["cortina", 2]])
                entity.remove()
            }
            if (player.isValid()) {
                clearCamera(player)
                if (player.getProperty("fox:modes") === MODE) revertForm(player) // acabou antes de a areia sair dele
                player.setProperty("fox:em_pe", false)
                if (isAlive(player)) player.addEffect("slow_falling", state.landed ? 30 : 200, { showParticles: false }) // no meio do caminho, a queda é de longe
            }
        }
    },
})

// Enviado pelo animation controller do jogador quando ele balança o braço (animation_controllers/susanoo_golpe.json)
mc.system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    const state = id === "fox:golpe_susanoo" && sourceEntity instanceof mc.Player && shukakuBody(sourceEntity)?.state
    if (state?.awake) state.swing = true
})

//-----------------DANO------------------------//
// A vida dele é state.life. A da entidade é sempre reposta e só serve para saber o dano
function hurtBody(state, damage, attacker) {
    if (!state.awake || damage <= 0) return // ainda se erguendo
    const now = mc.system.currentTick
    if (attacker?.id) state.foes.set(attacker.id, now + 200)
    // um golpe que pega o corpo e a cabeça no mesmo instante conta uma vez só, pelo maior
    const counted = state.hurtAt === now ? Math.max(0, damage - state.hurtBy) : damage
    state.hurtBy = state.hurtAt === now ? Math.max(state.hurtBy, damage) : damage
    state.hurtAt = now
    state.life = Math.max(0, state.life - counted)
    const quarter = Math.ceil(state.life / BODY.life * 4)
    if (quarter < (state.quarter ?? 4)) { // solta areia a cada quarto perdido
        burst(state.entity.dimension, bodyPoint(state, [4, 0, 14]), 6, [["nuvem", 1.6], ["graos", 1.8], ["fitas", 1.4]])
        sound(state.entity.dimension, "mob.ravager.hurt", state.where, 4, 0.5)
    }
    state.quarter = quarter
    showLife(state)
}

mc.world.afterEvents.entityHurt.subscribe(({ hurtEntity, damage, damageSource }) => {
    const state = stateOf(hurtEntity)
    if (!state || !hurtEntity.isValid()) return
    const health = hurtEntity.getComponent("minecraft:health"), { damagingEntity } = damageSource
    if (health.currentValue > 0) health.resetToMaxValue()
    if (damagingEntity?.id !== state.player.id) hurtBody(state, damage, damagingEntity)
}, { entityTypes: [TYPE] })

addLifeSource(entity => {
    const state = entity.typeId === TYPE && stateOf(entity)
    return state ? { current: state.life, max: BODY.life, hurt: damage => hurtBody(state, damage) } : undefined
})

// Preso, puxado ou arremessado por um jutsu (ninja/strength.js). Se o jogador cair do assento, stayMounted o põe de volta
setBody(TYPE, {
    hold(entity) {
        const state = stateOf(entity)
        if (!state?.awake) return
        lockMovement(state.player, 3)
        entity.clearVelocity()
    },
    launch(entity, velocity) {
        if (!stateOf(entity)?.awake) return
        entity.clearVelocity()
        entity.applyImpulse(velocity)
    },
    move(entity, spot) {
        const state = stateOf(entity)
        if (!state?.awake) return
        lockMovement(state.player, 3)
        entity.teleport(spot, { keepVelocity: false })
    },
})

// sobras de quem fechou o mundo com ele de pé
mc.system.runInterval(() => {
    for (const dim of new Set(mc.world.getAllPlayers().map(player => player.dimension))) for (const leftover of dim.getEntities({ type: TYPE })) if (!stateOf(leftover)) leftover.remove()
}, 40)
// e quem volta acorda no ar, na altura da cabeça dele
const ASLEEP = "fox:neiri"
mc.system.runInterval(() => {
    for (const { player, awake } of states) if (awake && player.isValid() && !player.getDynamicProperty(ASLEEP)) player.setDynamicProperty(ASLEEP, true)
}, 20)
mc.world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    if (!player.getDynamicProperty(ASLEEP) || inShukaku(player)) return
    player.setDynamicProperty(ASLEEP, undefined)
    clearCamera(player)
    if (initialSpawn) player.addEffect("slow_falling", 300, { showParticles: false })
})
