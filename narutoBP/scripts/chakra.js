import * as mc from "@minecraft/server"
import { ActionFormData, ModalFormData } from "@minecraft/server-ui"
import {roundCeil} from "./modes.js"
import { CHAKRA, FORMS } from "./ninja/config.js"
import { isIntangible } from "./ninja/intangible.js"

// Ids de quem não recupera chakra agachado agora: preso pelo dragão ou dentro do domo do Mokuton (jutsus/elements/wood.js)
export const rechargeBlocked = new Set()


// O mesmo, mas por um tempo: id -> tick em que volta a recuperar (bastões negros, em jutsus/sixPaths.js)
const blockedUntil = new Map()
export const blockRecharge = (player, ticks) => blockedUntil.set(player.id, Math.max(blockedUntil.get(player.id) ?? 0, mc.system.currentTick + ticks))
export const freeRecharge = player => blockedUntil.delete(player.id)
export const rechargeWait = player => Math.max(0, (blockedUntil.get(player.id) ?? 0) - mc.system.currentTick)
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => blockedUntil.delete(playerId))

console.warn("chakra.js loaded successfully")


initialize()

export function updateChakra(player, value) {
    player.setProperty("fox:chakra", value)
}

function repeat() {
    const players = mc.world.getAllPlayers()
    for (const player of players) {
        //modos--------------------------------------------//
        const mode = player.getProperty('fox:modes')
        // o susanoo perfeito gasta o dele em ninja/perfectSusanoo.js
        const drain = mode === "susanoop" ? 0 : FORMS.find(form => form.id === mode)?.chakraPerSecond
        if (drain > 0) chakraDownRate(player, drain / 20)
    }
    for (const player of players) {
        let maxChakra = player.getProperty("fox:chakra_max")
        let chakra = player.getProperty("fox:chakra")
        // no susanoo perfeito, agachar serve para descer voando; e a intangibilidade gasta, não recupera
        if (chakra < maxChakra && player.isSneaking && !isIntangible(player) && !rechargeBlocked.has(player.id) && !rechargeWait(player) && player.getProperty("fox:modes") !== "susanoop") {
            player.setProperty("fox:chakra", chakra + maxChakra * CHAKRA.recovery / 2000)
        } else if (chakra > maxChakra) {
            player.setProperty("fox:chakra", maxChakra)
        }
    }
}



export function chakraDownRate(player, value) {

    if (player.getProperty("fox:chakra") > 0) {
        let i = player.getProperty("fox:chakra")


        if (i <= value) {
            i -= i
        } else {
            i -= value
        }

        player.setProperty("fox:chakra", i)
    }
    else {
        player.triggerEvent("fox:normal")
        player.setProperty("fox:modes", 'none')
    }

}



function initialize() {
    mc.system.runInterval(() => {
        repeat()
    })
}

