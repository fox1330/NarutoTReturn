import * as mc from "@minecraft/server"
import { chakraDownRate, chakraLeft } from "./chakra.js"
import { effect, frontOf, sound, up } from "./jutsus/elements/base.js"
import { interruptCombo } from "./ninja/attackCombo.js"
import { BEAST_CLOAKS } from "./ninja/config.js"
import { isHidden } from "./ninja/intangible.js"
import { tune } from "./ninja/loadBalance.js"
import { isRising } from "./ninja/rising.js"
import { isCasting } from "./ninja/seals.js"
import { moveDirection } from "./ninja/superJump.js"
import { msg, t } from "./ninja/text.js"

// Dash: apertar pular de novo no ar. Vai para o lado em que o jogador anda; parado, para onde ele olha. Um por salto.
// A propriedade fox:dash avisa o resource pack, que toca running_air até o jogador cair no chão

// strength: impulso para o lado; cloak: o mesmo nos mantos de fera; height: impulso para cima. cooldown: segundos
const DASH = { strength: 5, cloak: 10, height: 0.5, cost: 5, cooldown: 1.5 }
tune(["dash"], {
    strength: [DASH, "strength", { max: 30 }],
    beast_cloak_strength: [DASH, "cloak", { max: 30 }],
    upward_strength: [DASH, "height", { max: 5 }],
    chakra_cost: [DASH, "cost"],
    cooldown_seconds: [DASH, "cooldown", { max: 600 }],
})
const PROPERTY = "fox:dash"
const TICKS = 6 // duração do rastro. Enquanto isso, atacar não faz nada: o impulso do golpe frearia o dash
const MIN_AIR = 3 // ticks no ar antes de valer, para o próprio pulo não contar como o segundo aperto
const FLY_TAP = 8 // no criativo, dois apertos mais próximos que isto são para voar, e não para o dash

// Formas em que o dash não funciona: susanoo 1, a transição para o 2, susanoo 2 e susanoo perfeito
const NO_DASH = ["susanoot1", "psusanoo", "susanoo", "susanoop"]

const states = new Map() // id do jogador -> { pressed, pressedAt, air, used, readyAt, until }
const pressingJump = player => player.isJumping || player.inputInfo.getButtonState(mc.InputButton.Jump) === mc.ButtonState.Pressed
// com o élitro, pular no ar é para planar
const hasElytra = player => player.getComponent("minecraft:equippable")?.getEquipment(mc.EquipmentSlot.Chest)?.typeId === "minecraft:elytra"

const canDash = player => !player.isFlying && !player.isGliding && !player.isSleeping
    && !NO_DASH.includes(String(player.getProperty("fox:modes"))) && player.getProperty("fox:pose") === "none"
    && player.inputPermissions.movementEnabled && !player.getComponent("minecraft:riding")
    && !isRising(player) && !isCasting(player) && !hasElytra(player)
    && (player.getComponent("minecraft:health")?.currentValue ?? 0) > 0

function dash(player, state, now) {
    if (chakraLeft(player) < DASH.cost) return player.onScreenDisplay.setActionBar(msg("§c", t("error.low_chakra", DASH.cost)))
    const walk = moveDirection(player), dir = walk.x || walk.z ? walk : frontOf(player)
    const strength = BEAST_CLOAKS.includes(String(player.getProperty("fox:modes"))) ? DASH.cloak : DASH.strength
    if (DASH.cost > 0) chakraDownRate(player, DASH.cost)
    interruptCombo(player)
    player.applyKnockback(dir.x, dir.z, strength, DASH.height)
    player.setProperty(PROPERTY, true)
    Object.assign(state, { used: true, readyAt: now + DASH.cooldown * 20, until: now + TICKS })
    if (isHidden(player)) return
    effect(player.dimension, "fox:fx_poeira", up(player.location, 0.2), 0.8)
    effect(player.dimension, "fox:fx_vento", up(player.location, 0.9), 0.4)
    sound(player.dimension, "mob.enderdragon.flap", player.location, 0.8, 1.9)
}

function update(player, now) {
    let state = states.get(player.id)
    if (!state) states.set(player.id, state = { pressed: true, pressedAt: 0, air: 0, used: false, readyAt: 0, until: undefined })
    if (state.until !== undefined) {
        if (now >= state.until) {
            state.until = undefined
            player.setProperty(PROPERTY, false)
        } else if (!isHidden(player)) effect(player.dimension, "fox:ar_rastro_nuvem", up(player.location, 0.9), 0.9, undefined, { red: 0.9, green: 0.95, blue: 1 })
    }
    if (player.isOnGround || player.isInWater || player.isClimbing) {
        state.air = 0
        state.used = false
    } else state.air++
    const pressed = pressingJump(player)
    if (pressed && !state.pressed) {
        const toFly = now - state.pressedAt < FLY_TAP && player.getGameMode() === mc.GameMode.creative
        state.pressedAt = now
        if (state.air >= MIN_AIR && !state.used && !toFly && now >= state.readyAt && canDash(player)) dash(player, state, now)
    }
    state.pressed = pressed
}

mc.system.runInterval(() => {
    for (const player of mc.world.getAllPlayers()) {
        try { update(player, mc.system.currentTick) } catch (error) { console.warn(`[dash] ${error}`) }
    }
})

// A propriedade fica salva: quem saiu do mundo no meio de um dash voltaria nele
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => {
    states.delete(player.id)
    if (player.getProperty(PROPERTY)) player.setProperty(PROPERTY, false)
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => states.delete(playerId))
