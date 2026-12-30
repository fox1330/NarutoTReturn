import * as mc from "@minecraft/server"

// Trava os pés do jogador enquanto ele usa uma skill, sem travar a câmera: dá para continuar mirando.
// Quem trava diz por quanto tempo, e daqui sai a liberação, mesmo que a skill pare no meio.
const locks = new Map() // id do jogador -> { player, until }

export function lockMovement(player, ticks) {
    const until = mc.system.currentTick + ticks, lock = locks.get(player.id)
    if (lock) lock.until = Math.max(lock.until, until)
    else locks.set(player.id, { player, until })
    player.inputPermissions.movementEnabled = false
}

mc.system.runInterval(() => {
    for (const [id, { player, until }] of locks) {
        if (player.isValid() && player.getComponent("minecraft:health").currentValue > 0 && mc.system.currentTick < until) continue
        locks.delete(id)
        if (player.isValid()) player.inputPermissions.movementEnabled = true
    }
})

// A trava fica salva no jogador: quem saiu do mundo no meio de uma skill voltaria preso
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => {
    if (!locks.has(player.id)) player.inputPermissions.movementEnabled = true
})
