import * as mc from "@minecraft/server"
import { isUnseen } from "./intangible.js"
import { holdsGunbai } from "./gunbai.js"
import { isCasting } from "./seals.js"
import { inShukaku } from "./shukakuBody.js"

// Combo de socos e chutes do ataque comum. Só sai ao acertar uma entidade: em blocos e no ar fica o balanço do jogo. Cuida da animação e do impulso para a frente: o dano continua em modes.js.
// A propriedade fox:ataque_corpo diz qual golpe toca, e o resource pack faz o resto
// (animation_controllers/jogador/ataques.animation.json e animations/jogador/ataques.animation.json)
const PROPERTY = "fox:ataque_corpo"
const MOVING = "fox:movendo" // durante um soco, diz se as pernas continuam andando ou correndo

// Valores de fox:modes em que o combo vale. As transformações ficam de fora porque têm postura ou golpe próprios
const MODES = ["none", "kurama_mode"]

// Golpes, em ticks (20 = 1 s). next: duração do golpe, a partir de quando o próximo já pode cortá-lo;
// ticks: a animação inteira, que toca até o fim se o jogador não atacar de novo
const COMBO = [
    { id: "soco1", ticks: 15, next: 6 },
    { id: "soco2", ticks: 14, next: 6 },
    { id: "chute1", ticks: 20, next: 10 },
    { id: "chute2", ticks: 19, next: 9 },
    { id: "chute3", ticks: 19, next: 9 },
]
const PUNCH_1 = 0, PUNCH_2 = 1, KICKS = [2, 3, 4] // posições em COMBO
const KICK_CHANCE = 0.4 // a cada sorteio: chute ou a dupla de socos. Com 0.4, um em cada quatro golpes é chute
const LUNGE = 0.35 // força do impulso para a frente em cada golpe; para comparar, o dash usa 5
const BUFFER = 3 // um ataque até estes ticks antes da hora fica guardado e sai assim que puder
const DEFAULT_TICKS = 12 // quanto o soco do jogo continua liberado depois de cada balanço que não acertou ninguém
const AIM_REACH = 6 // com uma entidade na mira até esta distância, o balanço espera para ver se a acerta
const HIT_WAIT = 2 // ticks dessa espera

const states = new Map() // id do jogador -> { player, step, since, active, queued }
const defaults = new Map() // id do jogador -> { player, until }: batendo em bloco, no ar ou usando algo, com o soco do jogo
const lastUse = new Map() // id do jogador -> tick em que usou um item, o que também balança o braço

function canStrike(player) {
    return MODES.includes(String(player.getProperty("fox:modes")))
        && player.getProperty("fox:attacks") === "none" // rasengan e chidori têm a pose deles
        && player.getProperty("fox:pose") === "none"
        && !isUnseen(player)
        && !player.isSwimming && !player.isGliding && !player.isSleeping
        && !player.getComponent("minecraft:riding")
        && (player.getComponent("minecraft:health")?.currentValue ?? 0) > 0
}

// Sem ordem fixa, a não ser o soco 2, que sempre vem depois do soco 1
function nextStep(last) {
    if (last === PUNCH_1) return PUNCH_2
    if (Math.random() >= KICK_CHANCE) return PUNCH_1
    // nunca o mesmo golpe seguido: a propriedade não mudaria, e a animação não recomeçaria
    const kicks = KICKS.filter(kick => kick !== last)
    return kicks[Math.floor(Math.random() * kicks.length)]
}

// Pela direção do corpo, e não da mira: olhando para cima ou para baixo, o impulso é o mesmo.
// No ar, mantém a velocidade vertical, para não travar o pulo nem a queda
function lunge(player) {
    const yaw = player.getRotation().y * Math.PI / 180
    try { player.applyKnockback(-Math.sin(yaw), Math.cos(yaw), LUNGE, player.isOnGround ? 0 : player.getVelocity().y) } catch { }
}

// Pelo comando do jogador, e não pela velocidade: o impulso do golpe também move quem está parado
function syncMoving(player) {
    const { x, y } = player.inputInfo.getMovementVector(), moving = Math.hypot(x, y) > 0.1
    if (player.getProperty(MOVING) !== moving) player.setProperty(MOVING, moving)
}

function strike(player) {
    if (player.getProperty("fox:dash")) return // dash.js
    if (holdsGunbai(player)) return allowDefault(player) // quem bate é o leque, com o balanço do jogo
    const now = mc.system.currentTick, last = states.get(player.id)
    if (last && now < last.since + COMBO[last.step].next) {
        if (now >= last.since + COMBO[last.step].next - BUFFER) last.queued = true
        return
    }
    if (!canStrike(player) || isCasting(player)) return
    const step = nextStep(last?.step)
    states.set(player.id, { player, step, since: now, active: true, queued: false })
    defaults.delete(player.id)
    syncMoving(player)
    player.setProperty(PROPERTY, COMBO[step].id)
    lunge(player)
}

/** Solta o golpe no meio. A propriedade fica com ele: quem some com a animação é o resource pack (variable.dash) */
export function interruptCombo(player) {
    const state = states.get(player.id)
    if (state) Object.assign(state, { since: -100, active: false, queued: false })
}

// Bater em blocos ou no ar, colocar e arremessar não são ataques: continuam com o balanço do jogo
function allowDefault(player) {
    if (states.get(player.id)?.active || isCasting(player) || inShukaku(player) || !MODES.includes(String(player.getProperty("fox:modes")))) return
    if (!defaults.has(player.id)) player.setProperty(PROPERTY, "padrao")
    defaults.set(player.id, { player, until: mc.system.currentTick + DEFAULT_TICKS })
}

// Acertou alguém: o único jeito de sair um golpe do combo
mc.world.afterEvents.entityHitEntity.subscribe(({ damagingEntity }) => {
    strike(/** @type {mc.Player} */ (damagingEntity))
}, { entityTypes: ["minecraft:player"] })

// Todo balanço do braço: enviado pelo animation controller do jogador (ataque_corpo).
// O aviso pode chegar antes do acerto: com alguém na mira, espera um instante para o soco do jogo não piscar antes do combo
mc.system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    if (id !== "fox:ataque_corpo" || !(sourceEntity instanceof mc.Player)) return
    const using = mc.system.currentTick - (lastUse.get(sourceEntity.id) ?? -100) <= 5
    if (using || !sourceEntity.getEntitiesFromViewDirection({ maxDistance: AIM_REACH }).length) return allowDefault(sourceEntity)
    mc.system.runTimeout(() => { if (sourceEntity.isValid()) allowDefault(sourceEntity) }, HIT_WAIT)
})
mc.world.afterEvents.itemUse.subscribe(({ source }) => { lastUse.set(source.id, mc.system.currentTick) })
// colocar blocos, abrir portas: antes do evento, para chegar aqui primeiro que o balanço
mc.world.beforeEvents.playerInteractWithBlock.subscribe(({ player }) => { lastUse.set(player.id, mc.system.currentTick) })

// A animação termina sozinha no resource pack (variable.ataque_peso), e a propriedade fica com o último golpe:
// mudá-la no fim dava um tranco no jogador. Só volta a "none" se algo interrompe o golpe, como se transformar
mc.system.runInterval(() => {
    const now = mc.system.currentTick
    for (const [id, state] of states) {
        const { player, step, since, active, queued } = state
        if (!player.isValid()) { states.delete(id); continue }
        if (queued && now >= since + COMBO[step].next) {
            state.queued = false
            strike(player)
            if (states.get(id) !== state) continue
        }
        if (!active) continue
        if (now - since >= COMBO[step].ticks) state.active = false
        else if (!canStrike(player)) {
            player.setProperty(PROPERTY, "none")
            state.active = false
        } else syncMoving(player)
    }
    for (const [id, { player, until }] of defaults) {
        if (player.isValid() && now < until) continue
        defaults.delete(id)
        if (player.isValid()) player.setProperty(PROPERTY, "none")
    }
})

// A propriedade fica salva: quem saiu do mundo no meio de um golpe voltaria nele
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => {
    states.delete(player.id)
    defaults.delete(player.id)
    if (player.getProperty(PROPERTY) !== "none") player.setProperty(PROPERTY, "none")
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    states.delete(playerId)
    defaults.delete(playerId)
    lastUse.delete(playerId)
})
