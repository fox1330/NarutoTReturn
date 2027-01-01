import * as mc from "@minecraft/server"
import { cloakEffects } from "./ninja/cloakEffects.js"
import { BEAST_CLOAKS } from "./ninja/config.js"
import { lockMovement } from "./ninja/inputLock.js"
import { tune } from "./ninja/loadBalance.js"
import { applyHealth, healthProportion } from "./ninja/playerData.js"
import { setRising } from "./ninja/rising.js"

// Transformação nos mantos 4 a 7: quando cada parte começa. O que aparece na tela está em ninja/cloakEffects.js.
// De pé (sem manto, ou com os mantos 1 a 3), "pm4" dispara a animação que põe o jogador nas quatro patas.
// Já num manto de fera, ele sobe para um maior sem voltar atrás: fica no mesmo corpo até o estouro, e as caudas novas crescem nele.
const STANDING = 148 // ticks da animação de "pm4" até a troca (animations/kc_cloak4.json)
const CHARGE_LIMIT = 220 // desiste se a animação nunca terminar
const RISE = { kc_cloak5: 70, kc_cloak6: 80, kc_cloak7: 90 } // ticks da subida a partir de um manto de fera
for (const [cloak, name] of [["kc_cloak5", "Kc_cloak 5"], ["kc_cloak6", "Kc_cloak 6"], ["kc_cloak7", "Kc_cloak 7"]]) tune(["modes", name], { rise_seconds_from_smaller_cloak: [RISE, cloak, { min: 1.5, max: 20, x: 20 }] })

const activeStates = new Map() // id do jogador -> { interval, stop }

//-----------------AUXILIARES------------------------//
function command(player, text) {
    try { player.runCommand(text) } catch { }
}

function effect(player, name, cfg, scale = 1, height = 0) {
    const vars = new mc.MolangVariableMap()
    vars.setColorRGB("variable.cor", cfg.color)
    vars.setFloat("variable.tam", cfg.sizeOf * scale)
    const { x, y, z } = player.location
    // falha se o chunk não estiver carregado; é só visual, então ignora
    try { player.dimension.spawnParticle(name, { x, y: y + height, z }, vars) } catch { }
}

function sound(player, name, volume, pitch) {
    try { player.dimension.playSound(name, player.location, { volume, pitch }) } catch { }
}

function shakeCamera(player, intensity, seconds) {
    const strength = Math.min(4, intensity).toFixed(2)
    command(player, `camerashake add @a[r=24] ${strength} ${seconds} positional`)
}

function shove(player, cfg) {
    const center = player.location
    const targets = player.dimension.getEntities({ location: center, maxDistance: 5 + cfg.sizeOf * 3 })
    for (const target of targets) {
        if (target.id === player.id) continue
        const dx = target.location.x - center.x
        const dz = target.location.z - center.z
        const dist = Math.hypot(dx, dz) || 1
        try { target.applyKnockback(dx / dist, dz / dist, cfg.knockback, 0.5) } catch { }
    }
}

//-----------------SELO SOLTO: O ESTOURO------------------------//
function climax(player, cfg) {
    effect(player, "fox:fx_clarao", cfg, 1, 1)
    effect(player, "fox:fx_feixe", cfg)
    effect(player, "fox:fx_feixe_nucleo", cfg)
    effect(player, "fox:fx_poeira", cfg, 1, 0.2)
    shakeCamera(player, cfg.shaking * 1.6, 1.5)
    const { red, green, blue } = cfg.color
    const color = [red, green, blue].map(c => Math.round(c * 255)).join(" ")
    command(player, `camera @s fade time 0.05 0.1 0.6 color ${color}`)
    sound(player, "random.explode", 2, 0.6)
    sound(player, "mob.warden.sonic_boom", 2, 0.8)
    sound(player, "ambient.weather.thunder", 2, 0.9)
    shove(player, cfg)
}

//-----------------CONTROLE------------------------//
function finish(id) {
    const state = activeStates.get(id)
    if (!state) return
    mc.system.clearRun(state.interval)
    activeStates.delete(id)
    setRising(id, false)
    state.stop?.()
}
export function cancelTransformation(player) {
    if (!activeStates.has(player.id)) return
    finish(player.id)
    command(player, "inputpermission set @s movement enabled")
}

/** cloak: em qual dos mantos de fera a transformação termina */
export function transformKcCloak4(player, cloak = "kc_cloak4") {
    const { id } = player, from = player.getProperty("fox:modes"), climbing = BEAST_CLOAKS.includes(from)
    if (from === cloak || from === "pm4") return
    finish(id) // o resto dos efeitos do manto anterior
    const effects = cloakEffects(player, cloak), total = climbing ? RISE[cloak] : STANDING
    let proportion = healthProportion(player), tick = 0, burstAt = -1

    const wear = form => {
        player.triggerEvent(`fox:${form}_stats`)
        player.setProperty("fox:modes", form)
    }
    if (climbing) player.playAnimation("animation.kc_cloak4.sobe", { blendOutTime: 0.1, stopExpression: `q.has_property('fox:modes') ? q.property('fox:modes') != '${from}' : 1.0` })
    else { // a animação trava o jogador e troca para kc_cloak4 no final
        player.setProperty("fox:modes", "pm4")
        player.triggerEvent("fox:kc_cloak3_stats")
    }
    setRising(id, true)

    const step = () => {
        if (!player.isValid()) return finish(id)
        if (player.getComponent("minecraft:health").currentValue <= 0) return cancelTransformation(player)
        const mode = player.getProperty("fox:modes")
        if (burstAt < 0) {
            if (climbing && tick > 2 && mode !== from) return finish(id) // algo tirou o manto no meio
            if (climbing ? tick < total : mode !== "kc_cloak4") {
                if (tick > Math.max(CHARGE_LIMIT, total)) return cancelTransformation(player)
                if (climbing) lockMovement(player, 4)
                return effects.charge(Math.min(tick++, total - 1), total)
            }
            if (climbing) proportion = healthProportion(player) // conta o que ele perdeu enquanto carregava
            if (climbing || cloak !== "kc_cloak4") wear(cloak) // a animação de pé sempre chega no 4; o estouro cobre a troca
            burstAt = tick
            setRising(id, false)
            effects.burst()
        }
        const elapsed = tick++ - burstAt
        if (elapsed > 3 && mode !== cloak) return finish(id) // destransformou no meio do estouro
        if (elapsed === 3) applyHealth(player, false, proportion) // a mesma parte da vida que tinha
        if (!effects.after(elapsed)) finish(id)
    }
    activeStates.set(id, {
        stop: effects.stop,
        interval: mc.system.runInterval(() => {
            try { step() } catch (error) {
                console.warn(`[transformation] ${error}`)
                finish(id)
            }
        }),
    })
}

//-----------------SELO SOLTO (ninja/unseal.js)------------------------//
// Sem a espera da carga: ele já chega no manto, e o chakra explode em volta em três ondas
const UNSEALED_BURST = { color: { red: 0.816, green: 0, blue: 0 }, sizeOf: 4.4, shaking: 2.4, knockback: 7 }
const BURST_DURATION = 90, PULSES = [0, 22, 46]

function ring(player, speed, seconds, height) {
    const vars = new mc.MolangVariableMap()
    vars.setFloat("variable.vel", speed)
    vars.setFloat("variable.vida", seconds)
    const { x, y, z } = player.location
    try { player.dimension.spawnParticle("fox:m4_onda", { x, y: y + height, z }, vars) } catch { }
}

/** ready: chamado quando a vida e os números do manto já valem */
export function unleashKcCloak4(player, ready) {
    cancelTransformation(player)
    const cfg = UNSEALED_BURST, { id } = player, proportion = healthProportion(player)
    player.triggerEvent("fox:kc_cloak4_stats")
    player.setProperty("fox:modes", "kc_cloak4")
    let tick = 0
    const interval = mc.system.runInterval(() => {
        if (!player.isValid() || (tick > 5 && player.getProperty("fox:modes") !== "kc_cloak4")) {
            mc.system.clearRun(interval)
            if (activeStates.get(id)?.interval === interval) activeStates.delete(id)
            return
        }
        const p = 1 - tick / BURST_DURATION, pulse = PULSES.indexOf(tick)
        if (pulse === 0) climax(player, cfg)
        else if (pulse > 0) {
            effect(player, "fox:fx_feixe", cfg, 1 - pulse * 0.2)
            effect(player, "fox:fx_feixe_nucleo", cfg, 1 - pulse * 0.2)
            effect(player, "fox:fx_poeira", cfg, 0.9, 0.2)
            sound(player, "random.explode", 2, 0.7 + pulse * 0.15)
            shakeCamera(player, cfg.shaking, 0.9)
            shove(player, cfg)
        }
        if (pulse >= 0) for (const [speed, height] of [[34, 0.2], [24, 1.2], [15, 2.4]]) ring(player, speed, 0.9, height)
        if (tick === 8) sound(player, "mob.enderdragon.growl", 3, 0.6)
        if (tick === 24) sound(player, "mob.ravager.roar", 3, 0.5)
        if (tick === 3) applyHealth(player, false, proportion)
        if (tick === 8) ready?.()
        if (tick % 4 === 0) {
            effect(player, "fox:fx_aura", cfg, 0.35 + p * 0.65)
            effect(player, "fox:fx_vento", cfg, 0.4 + p * 0.6, 0.5)
        }
        if (tick % 10 === 0) effect(player, "fox:fx_pedras", cfg, 0.4 + p * 0.6)
        if (tick % 15 === 5) shakeCamera(player, cfg.shaking * p, 0.8)
        if (++tick < BURST_DURATION) return
        mc.system.clearRun(interval)
        if (activeStates.get(id)?.interval === interval) activeStates.delete(id)
    })
    activeStates.set(id, { interval })
}
/** Os mesmos efeitos em volta de qualquer entidade, no tamanho pedido (ninja/awakening.js) */
export const chakraEffect = (entity, name, scale, height) => effect(entity, name, UNSEALED_BURST, scale, height)
/** O chakra que continua vazando dele enquanto o selo está solto */
export const auraKcCloak4 = player => effect(player, "fox:fx_aura", UNSEALED_BURST, 0.22)

// Morrer ou sair no meio da transformação não pode deixar o jogador travado
mc.world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    if (deadEntity.isValid()) cancelTransformation(deadEntity)
}, { entityTypes: ["minecraft:player"] })
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => finish(playerId))

mc.world.afterEvents.playerSpawn.subscribe(({ player }) => {
    command(player, "inputpermission set @s movement enabled")
    if (player.getProperty("fox:modes") === "pm4") {
        player.triggerEvent("fox:normal")
        player.setProperty("fox:modes", "none")
    }
})
