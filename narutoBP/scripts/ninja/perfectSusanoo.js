import * as mc from "@minecraft/server"
import { chakraDownRate } from "../chakra.js"
import { tune } from "./loadBalance.js"
import { SUSANOO_COLORS, FORMS } from "./config.js"
import { up, effect, shove, hurt, frontOf, mountOf, normalize, canHurt, sound, addVec } from "../jutsus/elements/base.js"
import { addLifeSource } from "./lifeShare.js"
import { isHeld, setBody } from "./strength.js"
import { lockMovement } from "./inputLock.js"
import { msg, t } from "./text.js"

// O susanoo perfeito é uma entidade gigante (entities/susanoo/susanoo_perfeito.json) que o jogador monta, na altura da cabeça.
// A cabeça segue o olhar do jogador no resource pack (animation.susanoo_perfeito.olhar).

//-----------------CONFIGURAÇÃO------------------------//
const TYPE = "fox:susanoo_perfeito"
const MODE = "susanoop"
const FORM = FORMS.find(form => form.id === MODE) // o chakra que ele gasta fica lá
const BODY = {
    strength: 300,  // dano que ele aguenta antes de quebrar. Enquanto dura, o jogador não se fere (damage_sensor no player.json)
    head: 10,  // quanto custa cada golpe que acertaria o jogador lá dentro
    cooldown: 15, // segundos para invocar de novo depois de quebrar
}
const STRIKE = { damage: 4, reach: 13, front: 8, cooldown: 18, impact: 8 }
tune(["modes", FORM.name], {
    damage_buff_percent: [FORM, "bonus", { max: 10000 }], sword_damage: [STRIKE, "damage"], sword_reach: [STRIKE, "reach", { min: 3, max: 40 }],
    chakra_cost_per_second: [FORM, "chakraPerSecond"], susanoo_health: [BODY, "strength", { min: 1 }], health_lost_per_head_hit: [BODY, "head"],
    cooldown_after_breaking_seconds: [BODY, "cooldown", { max: 3600 }], resistance_level: [FORM, "resistance", { max: 5, integer: true }],
})
const CLEARANCE_HEIGHT = 22 // blocos de espaço para ele caber

const FLIGHT = {
    speed: [0.65, 1.5], rampUp: 45, // blocos por tick ao começar e no máximo, e ticks até chegar lá
    side: 0.6, rise: 0.75, descend: 0.8, smooth: 0.14, boost: 1.1,
    impactHit: 31, // ticks entre um som de asa e outro
}
tune(["modes", FORM.name], { starting_flight_speed: [FLIGHT.speed, 0, { min: 0.1, max: 5 }], max_flight_speed: [FLIGHT.speed, 1, { min: 0.1, max: 5 }] })

const ENTRANCE = 90 // ticks da animação de entrada
// Onde ficam os olhos durante a entrada, a cada 5 ticks: [altura, distância à frente]
const PATH = [[4.14, 9.05], [4.78, 8.92], [6.06, 8.53], [8.42, 7.18], [10.36, 5.08], [11.22, 3.41], [11.71, 2.27], [12.23, 2.01], [12.98, 2.26], [14.08, 3.31], [15.39, 3.33], [15.89, 2.7], [16.21, 1.94], [16.38, 1.38], [16.47, 1], [16.51, 0.91], [16.47, 0.99], [16.45, 1.19], [16.42, 1.39]]
const SEAT_HEIGHT = 16.4

const activeStates = new Map() // id do jogador -> estado
const exits = new Map() // id do jogador -> tick em que saiu
const broken = new Map() // id do jogador -> tick em que quebrou
const falling = new Map() // id do jogador -> { jogador, desde }, até tocar o chão

export const inSusanoo = player => activeStates.has(player.id)
export const justLeft = player => mc.system.currentTick - (exits.get(player.id) ?? -100) < 20

// Segundos que faltam para poder invocar de novo
export const susanooCooldown = player => Math.max(0, Math.ceil(BODY.cooldown - (mc.system.currentTick - (broken.get(player.id) ?? -BODY.cooldown * 20)) / 20))

//-----------------COR------------------------//
const colorIndex = player => {
    const color = player.getDynamicProperty("fox:cor_susanoo")
    return typeof color === "number" && SUSANOO_COLORS[color] ? color : 0
}
export const susanooColorOf = player => SUSANOO_COLORS[colorIndex(player)]

// Passa para a próxima cor. Se ele estiver invocado, muda na hora
export function switchSusanooColor(player) {
    const color = (colorIndex(player) + 1) % SUSANOO_COLORS.length
    player.setDynamicProperty("fox:cor_susanoo", color)
    const entity = activeStates.get(player.id)?.entity
    if (entity?.isValid()) entity.setProperty("fox:cor", color)
}

function command(player, text) {
    try { player.runCommand(text) } catch { }
}

//-----------------ENTRAR E SAIR------------------------//
// onLand é chamado quando ele acaba por conta própria (quebrou, chakra, morte). Agachar não tira: ver montar
export function summonSusanoo(player, onLand) {
    const missing = susanooCooldown(player)
    if (missing > 0) {
        player.onScreenDisplay.setActionBar(msg("§c", t("susanoo.wait", missing)))
        player.playSound("note.bass", { pitch: 0.7 })
        return false
    }
    const dim = player.dimension, front = frontOf(player)
    const ceiling = dim.getBlockFromRay(up(player.location, 1), { x: 0, y: 1, z: 0 }, { maxDistance: CLEARANCE_HEIGHT, includePassableBlocks: false })
    if (ceiling) {
        player.onScreenDisplay.setActionBar(msg("§c", t("susanoo.no_room")))
        return false
    }
    const base = { ...player.location }
    const entity = dim.spawnEntity(TYPE, base)
    entity.setRotation({ x: 0, y: player.getRotation().y })
    entity.setProperty("fox:cor", colorIndex(player))
    activeStates.set(player.id, { player, entity, onLand, front, base, where: base, strength: BODY.strength, t: 0, didMount: 0, strikeReadyAt: 0, properSeat: false, flight: undefined, wasJumping: true })

    command(player, "inputpermission set @s movement disabled")
    film(player, base, front)
    sound(dim, "mob.wither.spawn", base, 3, 0.6)
    sound(dim, "beacon.activate", base, 3, 0.5)
    return true
}

// Câmera de frente que sobe junto com ele durante a entrada
function film(player, base, front) {
    const side = { x: -front.z, y: 0, z: front.x }
    const point = (height, farAway, deviation) => {
        const center = up(base, Math.max(height, 6))
        const target = addVec(up(addVec(base, front, farAway), height), side, deviation)
        const dir = normalize(addVec(target, center, -1))
        const total = Math.hypot(target.x - center.x, target.y - center.y, target.z - center.z)
        const wall = player.dimension.getBlockFromRay(center, dir, { maxDistance: total, includePassableBlocks: false })
        if (!wall) return target
        const p = wall.block.location
        return addVec(center, dir, Math.max(4, Math.hypot(p.x - center.x, p.y - center.y, p.z - center.z) - 1.5))
    }
    try {
        player.camera.setCamera("minecraft:free", { location: point(5, 24, 10), facingLocation: up(base, 6) })
        player.camera.setCamera("minecraft:free", {
            location: point(13, 31, -6), facingLocation: up(base, 12),
            easeOptions: { easeTime: ENTRANCE / 20 - 0.4, easeType: mc.EasingType.InOutSine },
        })
    } catch { } // sem a câmera, a transformação continua normal
}

// Cacos do corpo inteiro voando, enquanto o jogador fica no ar no lugar da cabeça
function shatter(dim, pos, suffix) {
    for (const height of [2, 6, 10, 14, 17]) {
        effect(dim, `fox:sp_caco${suffix}`, up(pos, height), 3)
        effect(dim, `fox:sp_poeira${suffix}`, up(pos, height), 3)
    }
    effect(dim, "fox:fx_clarao", up(pos, 11), 5)
    effect(dim, "fox:fx_onda", up(pos, 0.4), 4)
    sound(dim, "random.glass", pos, 4, 0.5)
    sound(dim, "random.glass", pos, 4, 0.8)
    sound(dim, "random.explode", pos, 3, 0.7)
    sound(dim, "mob.wither.death", pos, 1.5, 1.3)
}

function breakApart(state) {
    const { player, where } = state, dim = player.dimension
    broken.set(player.id, mc.system.currentTick)
    if (state.entity.isValid()) state.entity.remove()
    shatter(dim, where, susanooColorOf(player).suffix)
    command(player, "camerashake add @a[r=60] 1.2 0.6 positional")
    // solta do ponto onde estava a cabeça; o que quebrou o susanoo não pode ferir o jogador logo em seguida
    player.teleport(eyeSpot(state, state.t))
    player.addEffect("resistance", 60, { amplifier: 4, showParticles: false })
    falling.set(player.id, { player, since: mc.system.currentTick })
    player.onScreenDisplay.setActionBar(msg("§c", t("susanoo.broke"), " §7", t("cooldown", BODY.cooldown)))
}

// Cai de verdade, mas perto do chão a queda é amortecida: ela não pode matar
function trackFall() {
    for (const [id, { player, since }] of falling) {
        const time = mc.system.currentTick - since
        if (!player.isValid() || player.getComponent("minecraft:health").currentValue <= 0 || time > 1200) {
            falling.delete(id)
            continue
        }
        const { y } = player.getVelocity()
        let near = false
        try { near = !!player.dimension.getBlockFromRay(up(player.location, 0.2), { x: 0, y: -1, z: 0 }, { maxDistance: 4 + Math.max(0, -y) * 4, includeLiquidBlocks: true, includePassableBlocks: false }) } catch { }
        if (near) player.addEffect("slow_falling", 20, { showParticles: false })
        if (time > 5 && (player.isOnGround || player.isInWater)) falling.delete(id)
    }
}

export function endSusanoo(player) {
    const state = activeStates.get(player.id)
    if (!state) return
    activeStates.delete(player.id)
    exits.set(player.id, mc.system.currentTick)
    const { entity } = state
    if (state.broke && player.isValid()) {
        command(player, "inputpermission set @s movement enabled")
        try { player.camera.clear() } catch { }
        try { breakApart(state) } catch (error) { console.warn(`[perfect susanoo] ${error}`) }
        return
    }
    let ground = state.base
    const suffix = player.isValid() ? susanooColorOf(player).suffix : ""
    if (entity.isValid()) {
        ground = { ...entity.location }
        for (const height of [3, 9, 15]) {
            effect(entity.dimension, "fox:fx_clarao", up(ground, height), 4)
            effect(entity.dimension, `fox:sp_coluna${suffix}`, ground)
        }
        sound(entity.dimension, "beacon.deactivate", ground, 3, 0.6)
        entity.remove()
    }
    if (!player.isValid()) return
    command(player, "inputpermission set @s movement enabled")
    try { player.camera.clear() } catch { }
    if (player.getComponent("minecraft:health").currentValue <= 0 || state.otherDimension) return
    try {
        player.teleport(ground)
        player.addEffect("slow_falling", state.flight ? 600 : 40, { showParticles: false }) // no ar, a queda pode ser longa
    } catch { }
}

//-----------------A CADA TICK------------------------//
const step = state => { state.where = { ...state.entity.location } }

function eyeSpot(state, t) {
    const i = Math.min(PATH.length - 1, t / 5), a = PATH[Math.floor(i)], b = PATH[Math.min(PATH.length - 1, Math.floor(i) + 1)], f = i % 1
    return up(addVec(state.where, state.front, a[1] + (b[1] - a[1]) * f), a[0] + (b[0] - a[0]) * f)
}

function entrance(state) {
    const { player, entity, t } = state
    const dim = entity.dimension, pos = entity.location
    player.teleport(eyeSpot(state, t)) // vai dentro da cabeça enquanto ele se levanta
    if (t === 0 || t === 30 || t === 50) {
        effect(dim, "fox:fx_onda", up(pos, 0.4), 3)
        effect(dim, "fox:fx_poeira", up(pos, 0.3), 4)
        sound(dim, "random.explode", pos, 2, 0.5)
        command(player, "camerashake add @a[r=60] 0.8 0.6 positional")
    }
    if (t === 65) { // abre as asas
        sound(dim, "mob.enderdragon.flap", pos, 4, 0.5)
        effect(dim, "fox:fx_onda", up(pos, 9), 4)
        effect(dim, "fox:fx_vento", up(pos, 9), 4)
    }
    if (t === ENTRANCE - 5) entity.triggerEvent("fox:assento")
    if (t < ENTRANCE) return
    entity.setProperty("fox:pronto", true)
    sound(dim, "mob.enderdragon.growl", pos, 3, 0.7)
    command(player, "inputpermission set @s movement enabled")
    try { player.camera.clear() } catch { }
}

function buildText(state) {
    const { player, entity } = state
    if (mountOf(player) === entity.id) {
        state.didMount++
        // O jogo pode multiplicar a posição do assento pela escala da entidade; nesse caso, usa o assento já dividido
        if (!state.properSeat && state.didMount >= 5) {
            state.properSeat = true
            if (player.location.y - entity.location.y > SEAT_HEIGHT * 2) {
                entity.triggerEvent("fox:assento_escalado")
                state.didMount = 0
            }
        }
        return
    }
    const yaw = entity.getRotation().y * Math.PI / 180
    state.front = { x: -Math.sin(yaw), y: 0, z: Math.cos(yaw) }
    // agachar tira do assento, e o jogo não deixa impedir. Ele espera flutuando no lugar da cabeça até soltar.
    // Para sair da forma, usa o pergaminho (openSusanoo em forms.js)
    player.teleport(eyeSpot(state, ENTRANCE))
    if (!player.isSneaking) entity.getComponent("minecraft:rideable")?.addRider(player)
}

//-----------------VOO------------------------//
const pressedJump = player => player.isJumping || player.inputInfo.getButtonState(mc.InputButton.Jump) === mc.ButtonState.Pressed

function takeOff(state) {
    const { player, entity } = state, dim = entity.dimension, pos = entity.location
    state.flight = { velocity: { x: 0, y: FLIGHT.boost, z: 0 }, rampUp: 0, yaw: player.getRotation().y, bend: 0, since: mc.system.currentTick, boom: false }
    entity.triggerEvent("fox:voar")
    entity.setProperty("fox:voando", true)
    effect(dim, "fox:fx_onda", up(pos, 0.4), 4)
    effect(dim, "fox:fx_poeira", up(pos, 0.3), 5)
    sound(dim, "mob.enderdragon.flap", pos, 4, 0.5)
    sound(dim, "mob.enderdragon.growl", pos, 2, 0.9)
    command(player, "camerashake add @a[r=40] 0.5 0.4 positional")
    player.onScreenDisplay.setActionBar(msg("§b", t("susanoo.fly"), " §8| §f", t("susanoo.up"), " §8| §f", t("susanoo.down"), " §8| §f", t("susanoo.exit")))
}

function land(state) {
    const { player, entity } = state, dim = entity.dimension, pos = entity.location
    state.flight = undefined
    entity.clearVelocity()
    entity.triggerEvent("fox:pousar")
    entity.setProperty("fox:voando", false)
    for (const name of ["fox:ritmo", "fox:curva", "fox:subida"]) entity.setProperty(name, 0)
    effect(dim, "fox:fx_onda", up(pos, 0.4), 3)
    effect(dim, "fox:fx_poeira", up(pos, 0.3), 4)
    sound(dim, "random.explode", pos, 1.5, 0.6)
    command(player, "camerashake add @a[r=40] 0.5 0.3 positional")
}

// As propriedades vão para todos os jogadores: só envia o que mudou de verdade
function display(entity, name, value) {
    if (Math.abs(entity.getProperty(name) - value) > 0.04) entity.setProperty(name, value)
}

function fly(state) {
    const { player, entity } = state, mounted = mountOf(player) === entity.id
    if (isHeld(entity)) { // preso: não decola, e no ar fica parado
        if (state.flight) state.flight.velocity = { x: 0, y: 0, z: 0 }
        return entity.clearVelocity()
    }
    const jumps = mounted && pressedJump(player)
    if (!state.flight) {
        if (jumps && !state.wasJumping) takeOff(state)
        state.wasJumping = jumps
        if (!state.flight) return
    }
    const { flight } = state, now = mc.system.currentTick, time = now - flight.since
    const look = player.getViewDirection(), front = frontOf(player)
    const walk = mounted ? player.inputInfo.getMovementVector() : { x: 0, y: 0 } // x positivo é a esquerda
    const drop = !mounted && player.isSneaking

    flight.rampUp = walk.y > 0.3 ? Math.min(1, flight.rampUp + 1 / FLIGHT.rampUp) : Math.max(0, flight.rampUp - 0.05)
    const quickness = (FLIGHT.speed[0] + (FLIGHT.speed[1] - FLIGHT.speed[0]) * flight.rampUp) * walk.y
    const side = walk.x * FLIGHT.side
    const target = {
        x: look.x * quickness + front.z * side,
        y: look.y * quickness + (jumps ? FLIGHT.rise : 0) - (drop ? FLIGHT.descend : 0),
        z: look.z * quickness - front.x * side,
    }
    if (time > 10) flight.velocity = addVec(flight.velocity, addVec(target, flight.velocity, -1), FLIGHT.smooth) // antes disso é o impulso da decolagem
    entity.clearVelocity()
    entity.applyImpulse(flight.velocity)

    // vira aos poucos para onde o jogador olha e se inclina na curva
    const missing = ((player.getRotation().y - flight.yaw + 540) % 360 + 360) % 360 - 180
    flight.yaw += missing * 0.22
    entity.setRotation({ x: 0, y: flight.yaw })
    flight.bend += (Math.max(-1, Math.min(1, -missing / 35 + walk.x * 0.5)) - flight.bend) * 0.2
    const rhythm = Math.min(1, Math.max(0, walk.y) * (0.45 + flight.rampUp * 0.55))
    display(entity, "fox:ritmo", rhythm)
    display(entity, "fox:curva", Math.max(-1, Math.min(1, flight.bend)))
    const climb = Math.max(0, Math.min(1, flight.velocity.y / 0.7))
    display(entity, "fox:subida", climb)

    const dim = entity.dimension, pos = entity.location
    if (time % FLIGHT.impactHit === FLIGHT.impactHit - 1 && (rhythm < 0.8 || climb > 0.3)) sound(dim, "mob.enderdragon.flap", pos, 2.5, 0.6)
    if (flight.rampUp >= 1 && !flight.boom) { // chegou à velocidade máxima
        flight.boom = true
        effect(dim, "fox:fx_vento", up(pos, 14), 5)
        sound(dim, "mob.enderdragon.flap", pos, 4, 0.4)
        sound(dim, "random.explode", pos, 1.5, 1.4)
    } else if (flight.rampUp < 0.5) flight.boom = false

    if (time > 20 && flight.velocity.y < -0.05 && dim.getBlockFromRay(up(pos, 1), { x: 0, y: -1, z: 0 }, { maxDistance: 2.4, includePassableBlocks: false })) land(state)
}

function update(state) {
    const { player, entity } = state
    const isAlive = player.getComponent("minecraft:health").currentValue > 0
    // sem força, ou se a entidade morreu de uma vez só
    state.broke = isAlive && (state.strength <= 0 || !entity.isValid())
    if (state.broke) return false
    state.otherDimension = entity.isValid() && player.dimension.id !== entity.dimension.id
    if (!isAlive || !entity.isValid() || state.otherDimension || player.getProperty("fox:modes") !== MODE) return false
    step(state)
    if (state.t <= ENTRANCE) entrance(state)
    else {
        buildText(state)
        fly(state)
        if (player.getProperty("fox:chakra") <= 0) return false
        chakraDownRate(player, FORM.chakraPerSecond / 20)
        if (state.impactAt === mc.system.currentTick) impact(state)
        if (state.strikeEnd === mc.system.currentTick) entity.setProperty("fox:golpe", false)
    }
    state.t++
    return true
}

mc.system.runInterval(() => {
    for (const [id, state] of activeStates) {
        if (!state.player.isValid()) {
            activeStates.delete(id)
            if (state.entity.isValid()) state.entity.remove()
            continue
        }
        let keepsGoing = false
        try { keepsGoing = update(state) } catch (error) { console.warn(`[perfect susanoo] ${error}`) }
        if (!keepsGoing) state.onLand()
    }
    trackFall()
    if (mc.system.currentTick % 40 !== 0) return
    // sobras de quem saiu do mundo com ele ativo
    const ownOnes = new Set([...activeStates.values()].map(state => state.entity.id))
    for (const dim of new Set(mc.world.getAllPlayers().map(player => player.dimension))) {
        for (const leftover of dim.getEntities({ type: TYPE })) if (!ownOnes.has(leftover.id)) leftover.remove()
    }
})

//-----------------GOLPE------------------------//
export function swing(player) {
    const state = activeStates.get(player.id), now = mc.system.currentTick
    if (!state || state.t <= ENTRANCE || now < state.strikeReadyAt) return
    state.strikeReadyAt = now + STRIKE.cooldown
    state.impactAt = now + STRIKE.impact
    state.strikeEnd = now + STRIKE.cooldown - 2
    state.entity.setProperty("fox:golpe", true)
    sound(state.entity.dimension, "item.trident.throw", state.entity.location, 3, 0.4)
}

function impact({ player, entity }) {
    const dim = entity.dimension, front = frontOf(player), side = { x: -front.z, y: 0, z: front.x }
    const airborne = entity.getProperty("fox:voando")
    // voando, o golpe sai do peito para onde ele olha; no chão, à frente dos pés
    const center = airborne ? addVec(up(entity.location, 13), player.getViewDirection(), STRIKE.front + 3) : addVec(entity.location, front, STRIKE.front)
    for (let i = -3; i <= 3; i++) effect(dim, "fox:ve_corte", up(addVec(addVec(center, side, i * 2.5), front, 3 - Math.abs(i)), (airborne ? 0 : 4) - i), 5)
    effect(dim, "fox:fx_onda", up(center, 0.4), 2)
    if (!airborne) effect(dim, "fox:te_poeira", up(center, 0.3), 4)
    sound(dim, "random.explode", center, 2, 0.7)
    command(player, "camerashake add @a[r=40] 0.6 0.3 positional")
    for (const target of dim.getEntities({ location: center, maxDistance: STRIKE.reach })) {
        if (!canHurt(target, player)) continue
        const toward = addVec(target.location, entity.location, -1)
        if (toward.x * front.x + toward.z * front.z < 0) continue // atrás dele
        hurt(player, target, STRIKE.damage, "susanoo_sword")
        shove(target, normalize({ x: toward.x, y: 0, z: toward.z }), 3, 0.7)
    }
}

// Enviado pelo animation controller do jogador quando ele balança o braço
mc.system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    if (id === "fox:golpe_susanoo" && sourceEntity instanceof mc.Player) swing(sourceEntity)
})

//-----------------DANO------------------------//
// A vida do susanoo é estado.forca. A vida da entidade é sempre reposta e só serve para saber o dano
function hurtSusanoo(state, damage) {
    if (state.t <= ENTRANCE || state.strength <= 0) return // ainda se levantando
    state.strength = Math.max(0, state.strength - damage)
    const part = state.strength / BODY.strength, filled = Math.ceil(part * 20)
    const color = part > 0.5 ? "§9" : part > 0.25 ? "§e" : "§c"
    state.player.onScreenDisplay.setActionBar(`§fSusanoo ${color}${"|".repeat(filled)}§8${"|".repeat(20 - filled)}`)
    // racha a cada quarto perdido
    const quarter = Math.ceil(part * 4)
    if (quarter < (state.quarter ?? 4) && quarter > 0) {
        effect(state.entity.dimension, `fox:sp_caco${susanooColorOf(state.player).suffix}`, up(state.where, 11), 2)
        sound(state.entity.dimension, "random.glass", state.where, 3, 0.6)
    }
    state.quarter = quarter
}

// Preso, puxado ou arremessado por um jutsu (ninja/strength.js). No ar, quem move é o voo; no chão, um impulso
const stateOf = entity => [...activeStates.values()].find(state => state.entity.id === entity.id)
setBody(TYPE, {
    hold(entity) {
        const state = stateOf(entity)
        if (!state || state.t <= ENTRANCE) return
        lockMovement(state.player, 3)
        entity.clearVelocity()
    },
    launch(entity, velocity) {
        const state = stateOf(entity)
        if (!state || state.t <= ENTRANCE) return
        if (state.flight) return state.flight.velocity = velocity
        entity.clearVelocity()
        entity.applyImpulse(velocity)
    },
    move(entity, spot) { // se o jogador cair do assento, buildText o põe de volta
        const state = stateOf(entity)
        if (!state || state.t <= ENTRANCE) return
        lockMovement(state.player, 3)
        if (state.flight) state.flight.velocity = { x: 0, y: 0, z: 0 }
        entity.teleport(spot, { keepVelocity: false })
    },
})

addLifeSource(entity => {
    const state = entity.typeId === TYPE && [...activeStates.values()].find(e => e.entity.id === entity.id)
    return state ? { current: state.strength, max: BODY.strength, hurt: damage => hurtSusanoo(state, damage) } : undefined
})

mc.world.afterEvents.entityHurt.subscribe(({ hurtEntity, damage }) => {
    const health = hurtEntity.isValid() && hurtEntity.getComponent("minecraft:health")
    if (health && health.currentValue > 0) health.resetToMaxValue()
    const state = [...activeStates.values()].find(e => e.entity.id === hurtEntity.id)
    if (state?.player.isValid() && state.entity.isValid()) hurtSusanoo(state, damage)
}, { entityTypes: [TYPE] })

// Golpe que acertaria o jogador dentro da cabeça: vem do damage_sensor do entities/jogador/player.json
mc.system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    const state = id === "fox:cabeca_ferida" && sourceEntity && activeStates.get(sourceEntity.id)
    if (!state || !state.entity.isValid() || mc.system.currentTick < (state.headReadyAt ?? 0)) return
    state.headReadyAt = mc.system.currentTick + 10
    hurtSusanoo(state, BODY.head)
})

// Quem saiu do mundo durante a entrada volta sem poder andar
mc.world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    if (initialSpawn && player.getProperty("fox:modes") === MODE) command(player, "inputpermission set @s movement enabled")
})

// a recarga fica: sair do mundo e voltar não serve de atalho
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    exits.delete(playerId)
    falling.delete(playerId)
})
