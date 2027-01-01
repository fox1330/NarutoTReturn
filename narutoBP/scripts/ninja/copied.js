import * as mc from "@minecraft/server"
import { JUTSUS } from "./config.js"

// O jutsu que o sharingan de cada jogador guardou (quem copia e quem gasta é sharinganCopy.js).
// O inventário de jutsus que está na mão o mostra no último lugar (jutsuChoice.js).
const copies = new Map() // id do jogador -> { id, until, used }

export const copyOf = player => copies.get(player.id)
export const copiedJutsu = player => {
    const copy = copies.get(player.id)
    return copy && JUTSUS.find(jutsu => jutsu.id === copy.id)
}
export const keepCopy = (player, id, ticks) => copies.set(player.id, { id, until: mc.system.currentTick + ticks, used: false })
export const forgetCopy = player => copies.delete(player.id)
export const playersWithCopy = () => mc.world.getAllPlayers().filter(player => copies.has(player.id))

mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => copies.delete(playerId))
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => copies.delete(player.id)) // morrer apaga a cópia
