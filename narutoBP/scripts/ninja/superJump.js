import * as mc from "@minecraft/server"
import { chakraDownRate } from "../chakra.js"
import { effect, shove, sound, up } from "../jutsus/elements/base.js"
import { MAX_LEVEL } from "./config.js"
import { tune } from "./loadBalance.js"
import { levelOf } from "./playerData.js"

// Super pulo: agachado no chão, apertar pular. Precisa ser aprendido no pergaminho, e cada nível sobe mais. Andando, o salto vai para o lado em que o jogador anda.
// A queda do próprio salto não machuca: fox:super_jump liga isso no damage_sensor do entities/jogador/player.json.

// height: blocos no nível máximo. first: blocos no nível 1. forward: impulso para o lado, 0 = só para cima. cooldown: segundos
const SUPER_JUMP = { height: 8, first: 3, forward: 0.8, cost: 0, cooldown: 1 }
tune(["super_jump"], {
    height_blocks: [SUPER_JUMP, "height", { min: 1, max: 60 }],
    level_1_height_blocks: [SUPER_JUMP, "first", { min: 1, max: 60 }],
    forward_strength: [SUPER_JUMP, "forward", { max: 10 }],
    chakra_cost: [SUPER_JUMP, "cost"],
    cooldown_seconds: [SUPER_JUMP, "cooldown", { max: 600 }],
})
/** Blocos que o salto sobe em um nível; 0 para quem não aprendeu */
export const jumpHeight = level => level < 1 ? 0 : SUPER_JUMP.first + (SUPER_JUMP.height - SUPER_JUMP.first) * (level - 1) / (MAX_LEVEL.super_pulo - 1)
const PROPERTY = "fox:super_jump"
const PROTECTED = 5 // ticks em que a proteção continua depois de tocar o chão

// Velocidade para cima que leva até a altura pedida, com a gravidade e o atrito do ar do jogo
function launchSpeed(height) {
    let low = 0, high = 10
    for (let i = 0; i < 24; i++) {
        const speed = (low + high) / 2
        let y = 0
        for (let v = speed; v > 0; v = (v - 0.08) * 0.98) y += v
        if (y < height) low = speed
        else high = speed
    }
    return high
}

const states = new Map() // id do jogador -> { pressed, grounded, readyAt, since, landedAt }
const pressingJump = player => player.isJumping || player.inputInfo.getButtonState(mc.InputButton.Jump) === mc.ButtonState.Pressed

const canJump = player => player.isSneaking && levelOf(player, "super_pulo") > 0 && !player.isFlying && !player.isGliding && !player.isInWater && !player.isClimbing
    && player.getProperty("fox:modes") !== "susanoop" && player.getProperty("fox:pose") === "none"
    && player.inputPermissions.movementEnabled && !player.getComponent("minecraft:riding")

export function moveDirection(player) {
    const { x, y } = player.inputInfo.getMovementVector(), size = Math.hypot(x, y) // x positivo é a esquerda
    if (size < 0.05) return { x: 0, z: 0 }
    const yaw = player.getRotation().y * Math.PI / 180, sin = Math.sin(yaw), cos = Math.cos(yaw)
    return { x: (x * cos - y * sin) / size, z: (x * sin + y * cos) / size }
}

function dust(player, scale) {
    effect(player.dimension, "fox:fx_poeira", up(player.location, 0.2), scale)
}

function launch(player, state, now) {
    const dir = moveDirection(player)
    if (SUPER_JUMP.cost > 0) chakraDownRate(player, SUPER_JUMP.cost)
    player.setProperty(PROPERTY, true)
    shove(player, dir, dir.x || dir.z ? SUPER_JUMP.forward : 0, launchSpeed(jumpHeight(levelOf(player, "super_pulo"))))
    dust(player, 1)
    sound(player.dimension, "mob.enderdragon.flap", player.location, 1, 1.5)
    Object.assign(state, { since: now, landedAt: undefined, readyAt: now + SUPER_JUMP.cooldown * 20 })
}

// No ar: espera tocar o chão, ou qualquer coisa que já tire o dano da queda
function follow(player, state, now) {
    if (now - state.since < 4) return
    if (player.isInWater || player.isFlying || player.isGliding || player.isClimbing || player.getProperty("fox:modes") === "susanoop") {
        state.landedAt ??= now
    } else if (player.isOnGround && state.landedAt === undefined) {
        state.landedAt = now
        dust(player, 0.8)
        sound(player.dimension, "random.explode", player.location, 0.3, 1.8)
    }
    if (state.landedAt === undefined || now - state.landedAt < PROTECTED) return
    state.since = undefined
    player.setProperty(PROPERTY, false)
}

mc.system.runInterval(() => {
    const now = mc.system.currentTick
    for (const player of mc.world.getAllPlayers()) {
        let state = states.get(player.id)
        if (!state) states.set(player.id, state = { pressed: true, grounded: false, readyAt: 0 })
        if (state.since !== undefined) follow(player, state, now)
        const pressed = pressingJump(player), grounded = player.isOnGround
        // no tick em que o pulo chega aqui, o jogador pode já ter saído do chão
        if (pressed && !state.pressed && (grounded || state.grounded) && now >= state.readyAt && canJump(player)
            && (!SUPER_JUMP.cost || player.getProperty("fox:chakra") >= SUPER_JUMP.cost)) launch(player, state, now)
        state.pressed = pressed
        state.grounded = grounded
    }
}, 1)

// Morrer ou sair do mundo no meio do salto não pode deixar o jogador sem dano de queda
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => {
    states.delete(player.id)
    if (player.getProperty(PROPERTY)) player.setProperty(PROPERTY, false)
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => states.delete(playerId))
