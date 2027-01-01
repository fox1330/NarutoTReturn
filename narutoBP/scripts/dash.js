import * as mc from "@minecraft/server"
import { BEAST_CLOAKS } from "./ninja/config.js"
import { isRising } from "./ninja/rising.js"

const jumpTracker = new Map()

// Formas em que o dash não funciona: susanoo 1, a transição para o 2, susanoo 2 e susanoo perfeito
const NO_DASH = new Set(["susanoot1", "psusanoo", "susanoo", "susanoop"])

mc.system.runInterval(() => {
    const players = mc.world.getAllPlayers()

    for (const player of players) {
        const id = player.id
        if (NO_DASH.has(player.getProperty("fox:modes")) || player.getComponent("minecraft:riding") || isRising(player)) {
            jumpTracker.delete(id)
            continue
        }
        const nowY = player.location.y
        const onGround = player.isOnGround

        const data = jumpTracker.get(id) || {
            lastY: nowY,
            lastJumpTick: 0,
            dashArmed: false,
            hasJumped: false
        }

        const tick = mc.system.currentTick
        const goingUp = nowY > data.lastY + 0.15 // Detecta "subida" como pulo
        const justJumped = goingUp && !onGround && !data.hasJumped

        if (justJumped) {
            if (!player.isFlying && player.isSprinting && data.dashArmed && tick - data.lastJumpTick <= 20) {
                // SEGUNDO PULO DETECTADO - DASH
                const dir = player.getViewDirection()
                BEAST_CLOAKS.includes(player.getProperty("fox:modes")) ? player.applyKnockback(dir.x, dir.z, 10, 0.5) : player.applyKnockback(dir.x, dir.z, 5, 0.5)
                data.dashArmed = false
                data.hasJumped = true
                player.onScreenDisplay.setActionBar("DASH")
            } else {
                // PRIMEIRO PULO DETECTADO - ARMAR DASH
                data.dashArmed = true
                data.lastJumpTick = tick
                data.hasJumped = true

                // Resetar dashArmed depois de 30 ticks (1.5s)
                mc.system.runTimeout(() => {
                    const currentData = jumpTracker.get(id)
                    if (currentData) currentData.dashArmed = false
                }, 21)
            }
        }

        // Resetar "hasJumped" quando o player volta ao chão
        if (onGround) {
            data.hasJumped = false
        }

        data.lastY = nowY
        jumpTracker.set(id, data)
    }
}, 1)
