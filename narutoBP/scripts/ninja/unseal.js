import * as mc from "@minecraft/server"
import { addVec, effect, shakeCamera, sound, up } from "../jutsus/elements/base.js"
import { river } from "../boss/chainSealing.js"
import { awaken, closeCocoon, openingBurst, stopAwakening } from "./awakening.js"
import { auraKcCloak4, transformKcCloak4, unleashKcCloak4 } from "../transformation.js"
import { BEAST, PAPER, dropPaper, insideGate, leaveGate, loosenBeast, spotInGate } from "./sealGate.js"
import { isTransformed, revertForm } from "./forms.js"
import { inTrial, startTrial, trialHint } from "./kuramaTrial.js"
import { lockMovement } from "./inputLock.js"
import { KURAMA } from "./jinchuuriki.js"
import { BEAST_CLOAKS, UNSEALED } from "./config.js"
import { tune } from "./loadBalance.js"
import { applyHealth, isUnsealed, markUnsealed } from "./playerData.js"
import { isRising } from "./rising.js"
import { isCasting } from "./seals.js"
import { msg, t as text } from "./text.js"

// Soltar o selo: no portão do selo (sealGate.js), tocar nas grades arranca o papel, o chakra da Kurama entra no jinchuuriki
// e ele volta ao mundo já no Kc_cloak 4, bem mais forte (UNSEALED, em config.js).
// Com o selo solto, o chakra não para de crescer: a cada UNSEALED.climb segundos ele sobe um manto, até o 7.
// Zerou o chakra, ele se destransforma. O selo se fecha de novo quando o manto acaba.
const RULES = { enabled: 1, camera: 1 }
tune(["modes", "Kc_cloak 4 unsealed"], {
    can_unseal_at_the_gate: [RULES, "enabled", { max: 1, integer: true }],
    outside_camera_on_return: [RULES, "camera", { max: 1, integer: true }],
    damage_buff_percent: [UNSEALED, "bonus", { max: 10000 }],
    jutsu_damage_buff_percent: [UNSEALED, "jutsuBonus", { max: 10000 }],
    max_health: [UNSEALED, "health", { max: 1000 }],
    health_regeneration_per_second: [UNSEALED, "regeneration", { max: 1000 }],
    resistance_level: [UNSEALED, "resistance", { max: 5, integer: true }],
    speed_level: [UNSEALED, "speed", { min: -6, max: 30, integer: true }],
    jump_level: [UNSEALED, "jump", { max: 30, integer: true }],
    chakra_cost_per_second: [UNSEALED, "chakraPerSecond"],
    duration_seconds: [UNSEALED, "seconds", { max: 86400 }],
    seconds_until_next_cloak: [UNSEALED, "climb", { max: 86400 }],
    last_cloak: [UNSEALED, "last", { min: 4, max: 7, integer: true }],
    starts_with_full_health_and_chakra: [UNSEALED, "refill", { max: 1, integer: true }],
})

const TEAR = 34, FLOOD = 108 // ticks: o papel se solta; o chakra termina de entrar e ele volta ao mundo
const HINT = 15 // a esta distância do portão, em blocos, aparece como soltar
const ORANGE = { red: 1, green: 0.42, blue: 0.12 }
const releasing = new Set() // ids de quem está soltando o selo agora
const UNFINISHED = "fox:selo_no_meio" // gravado nele do fim do portão até o casulo se abrir: quem fecha o mundo aí não fica com o manto pela metade
const returning = new Set() // desses, os que já saíram do portão e ainda não chegaram ao mundo

const canRelease = player => RULES.enabled > 0 && insideGate(player) && KURAMA.isHolder(player) && !isUnsealed(player) && !releasing.has(player.id) && !inTrial(player)
const alive = player => player.isValid() && player.getComponent("minecraft:health").currentValue > 0

//-----------------NO PORTÃO------------------------//
function* release(player) {
    const dim = player.dimension, gate = { ...PAPER, z: -0.8 }
    if (isTransformed(player)) revertForm(player)
    let warned = false
    sound(dim, "random.anvil_land", gate, 3, 0.5)
    player.playAnimation("animation.jutsu.invocar", { blendOutTime: 0.2 })
    for (let t = 0; t < FLOOD; t++) {
        if (!alive(player) || !insideGate(player)) return
        lockMovement(player, 4)
        try { awaken(player, t, TEAR, FLOOD) } catch (error) { // o corpo dele, lá no mundo: é só o visual, nunca impede de soltar o selo
            if (!warned) console.warn(`[awakening] ${error}`)
            warned = true
        }
        const part = t / FLOOD, belly = up(player.location, 1)
        if (t < TEAR) { // o papel treme e solta brasas
            if (t % 3 === 0) effect(dim, "fox:ku_brasas", addVec(gate, { x: (Math.random() - 0.5) * 6, y: Math.random() * 12, z: 0 }), 4, { x: 0, y: 0.4, z: -1 })
            if (t % 10 === 0) shakeCamera(player, 0.3 + part, 0.6)
        }
        if (t === TEAR) { // e é arrancado: as correntes se soltam dela
            dropPaper()
            loosenBeast(true)
            sound(dim, "random.explode", gate, 4, 0.8)
            sound(dim, "random.anvil_break", BEAST, 5, 0.5)
            sound(dim, "mob.enderdragon.growl", BEAST, 6, 0.5)
            sound(dim, "mob.ravager.roar", BEAST, 5, 0.45)
            for (const x of [-9, 0, 9]) effect(dim, "fox:ku_faisca", up(addVec(gate, { x, y: 0, z: 0 }), 3), 5, { x: 0, y: 0.3, z: -1 })
            wave(dim, spotInGate(0, 0.4, -3), 22, 1.6)
            shakeCamera(player, 2.6, 1.4)
        }
        if (t > TEAR) { // o chakra dela atravessa as grades, cada vez mais, até ele
            const flow = (t - TEAR) / (FLOOD - TEAR), rivers = 1 + Math.floor(flow * 3)
            for (let i = 0; i < rivers; i++) {
                const bar = spotInGate([-12, -6, -0.5, 6, 12][Math.floor(Math.random() * 5)] + Math.random(), 1 + Math.random() * 10, -1)
                river(dim, bar, belly)
                if (i === 0) river(dim, addVec(BEAST, { x: (Math.random() - 0.5) * 16, y: 2 + Math.random() * 7, z: -6 }), bar)
            }
            if (t % 5 === 0) effect(dim, "fox:ku_suga", belly, 1 + flow * 2.4)
            if (t % 8 === 0) effect(dim, "fox:ku_vortice", player.location, 1.4 + flow * 2.6)
            if (t % 16 === 0) {
                wave(dim, up(player.location, 0.25), 10 + flow * 10, 1)
                sound(dim, "mob.warden.heartbeat", belly, 3, 0.7 + flow * 0.9)
                shakeCamera(player, 0.6 + flow * 1.6, 0.9)
            }
        }
        if (t % 2 === 0) player.onScreenDisplay.setActionBar(msg("§c§l", text("unseal.releasing")))
        yield
    }
    player.setDynamicProperty(UNFINISHED, true)
    player.setProperty("fox:modes", "kc_cloak3") // volta já com o começo do manto, como o corpo dele
    leaveGate(player, { color: ORANGE, arrive: () => arrive(player), hold: 0.55 })
    return true
}
function wave(dim, pos, speed, seconds) {
    const vars = new mc.MolangVariableMap()
    vars.setFloat("variable.vel", speed)
    vars.setFloat("variable.vida", seconds)
    try { dim.spawnParticle("fox:ku_onda", pos, vars) } catch { }
}

function giveUp(player, id) {
    releasing.delete(id)
    stopAwakening(id)
    if (player.isValid()) undoHalfway(player)
}
function undoHalfway(player) {
    if (!player.getDynamicProperty(UNFINISHED)) return
    player.setDynamicProperty(UNFINISHED, undefined)
    if (player.getProperty("fox:modes") === "kc_cloak3") revertForm(player)
}
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => undoHalfway(player))

function start(player) {
    if (player.isSneaking && !releasing.has(player.id) && startTrial(player)) return // enfrentar a Kurama
    if (!canRelease(player)) return
    const { id } = player, steps = release(player)
    releasing.add(id)
    const interval = mc.system.runInterval(() => {
        let done = true, released
        try { ({ done, value: released } = steps.next()) } catch (error) { console.warn(`[unseal] ${error}`) }
        if (!done) return
        mc.system.clearRun(interval)
        if (released) { // a trava só sai quando o casulo se abrir
            returning.add(id)
            return mc.system.runTimeout(() => { if (returning.delete(id)) giveUp(player, id) }, 60) // não chegou a voltar
        }
        giveUp(player, id)
    })
}
/** true enquanto o selo está sendo solto: não dá para sair pelo pergaminho no meio */
export const isReleasing = player => releasing.has(player.id)

// Tocar em qualquer parte do portão, com o ataque ou com o botão de usar
const isGate = block => block.typeId === "fox:portao_selo" || (block.typeId === "minecraft:barrier" && Math.abs(block.location.z) < 3)
mc.world.afterEvents.entityHitBlock.subscribe(({ damagingEntity, hitBlock }) => {
    if (damagingEntity instanceof mc.Player && insideGate(damagingEntity) && isGate(hitBlock)) start(damagingEntity)
}, { entityTypes: ["minecraft:player"] })
mc.world.beforeEvents.playerInteractWithBlock.subscribe(({ player, block, itemStack }) => {
    if (itemStack?.typeId === "fox:pergaminho" || !insideGate(player) || !isGate(block)) return // o pergaminho continua abrindo a tela
    mc.system.run(() => { if (player.isValid()) start(player) })
})

//-----------------DE VOLTA AO MUNDO------------------------//
const arrivedAt = new Map() // id do jogador -> tick em que voltou com o selo solto
const drained = new Set() // ids de quem zerou o chakra e vai se destransformar assim que puder
const climbs = new Map() // id do jogador -> { cloak, since }: o manto em que está e desde quando conta o tempo para o próximo
function arrive(player) {
    const { id } = player
    returning.delete(id)
    closeCocoon(player, RULES.camera > 0, opened => {
        if (!opened || !alive(player) || !KURAMA.isHolder(player)) return giveUp(player, id)
        releasing.delete(id)
        unleash(player)
    })
}
function unleash(player) {
    player.setDynamicProperty(UNFINISHED, undefined)
    markUnsealed(player, true)
    arrivedAt.set(player.id, mc.system.currentTick)
    climbs.delete(player.id)
    drained.delete(player.id)
    unleashKcCloak4(player, () => {
        if (!UNSEALED.refill) return
        applyHealth(player, true)
        player.setProperty("fox:chakra", player.getProperty("fox:chakra_max"))
    })
    openingBurst(player)
    player.onScreenDisplay.setActionBar(msg("§c§l", text("unseal.done")))
}

function close(player) { // o manto acabou, por qualquer motivo: o selo se fecha
    markUnsealed(player, false)
    arrivedAt.delete(player.id)
    climbs.delete(player.id)
    drained.delete(player.id)
    player.onScreenDisplay.setActionBar(msg("§6", text("unseal.closed")))
    sound(player.dimension, "beacon.deactivate", player.location, 1.2, 0.7)
}

// O jutsu que gastou o resto do chakra, ou a subida de manto, vai até o fim
const isIdle = player => alive(player) && !isRising(player) && !isCasting(player) && player.getProperty("fox:attacks") === "none"
// Nunca sobe num lugar à parte (portão do selo, Kamui, genjutsu)
const canClimb = player => isIdle(player) && player.inputPermissions.movementEnabled && !player.dimension.id.startsWith("fox:")

function climb(player, cloak, now) {
    const state = climbs.get(player.id), next = BEAST_CLOAKS[BEAST_CLOAKS.indexOf(cloak) + 1]
    if (!state) return climbs.set(player.id, { cloak, since: now })
    if (state.cloak !== cloak) { // chegou em outro manto: se foi pelo pergaminho, o tempo recomeça daqui
        if (state.next !== cloak) state.since = now
        state.cloak = cloak
        state.next = undefined
    }
    if (!next || !(UNSEALED.climb > 0) || Number(next.at(-1)) > UNSEALED.last) return
    if (now - state.since < UNSEALED.climb * 20 || !canClimb(player)) return
    state.since = now // conta do começo da subida: a transformação não atrasa o próximo manto
    state.next = next
    transformKcCloak4(player, next)
}

mc.system.runInterval(() => {
    const now = mc.system.currentTick
    for (const player of mc.world.getAllPlayers()) {
        try {
            if (insideGate(player) && Math.abs(player.location.z) < HINT) {
                const hints = [canRelease(player) && msg("§c", text("unseal.hint")), !releasing.has(player.id) && trialHint(player)].filter(Boolean)
                if (hints.length) player.onScreenDisplay.setActionBar(hints.length > 1 ? msg(hints[0], "\n", hints[1]) : hints[0])
            }
            if (!isUnsealed(player)) continue
            if (!arrivedAt.has(player.id)) arrivedAt.set(player.id, now) // voltou ao mundo ainda solto
            const passed = now - arrivedAt.get(player.id)
            const cloak = player.getProperty("fox:modes"), inCloak = BEAST_CLOAKS.includes(cloak)
            if (passed > 20 && !inCloak) close(player)
            else if (drained.has(player.id) && isIdle(player)) revertForm(player)
            else if (UNSEALED.seconds > 0 && passed >= UNSEALED.seconds * 20) revertForm(player)
            else {
                if (now % 10 === 0) auraKcCloak4(player)
                if (inCloak && !drained.has(player.id)) climb(player, cloak, now)
            }
        } catch (error) { console.warn(`[unseal] ${error}`) }
    }
}, 5)
// Visto a cada tick: agachado, o chakra volta a subir logo depois de zerar. Nos primeiros ticks ele ainda está enchendo (UNSEALED.refill)
mc.system.runInterval(() => {
    for (const player of mc.world.getAllPlayers()) {
        const since = arrivedAt.get(player.id)
        if (since !== undefined && mc.system.currentTick - since > 20 && player.getProperty("fox:chakra") < 1) drained.add(player.id)
    }
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    arrivedAt.delete(playerId)
    climbs.delete(playerId)
    drained.delete(playerId)
    releasing.delete(playerId)
})
