import * as mc from "@minecraft/server"

// Selos de mão antes de um jutsu, e a pose de quem solta o jutsu pela boca.
// A propriedade fox:jutsu diz qual pose toca, e o resource pack faz o resto
// (animation_controllers/jogador/selos.animation.json e animations/jogador/selos.animation.json)
const PROPERTY = "fox:jutsu"
export const SEAL_TICKS = 10 // animation.player.jutsu inteira: o jutsu só sai depois dela

const poses = new Map() // id do jogador -> { player, pose, until }

function setPose(player, pose, ticks) {
    poses.set(player.id, { player, pose, until: mc.system.currentTick + ticks })
    player.setProperty(PROPERTY, pose)
}

export const makeSeals = player => setPose(player, "selos", SEAL_TICKS)
/** Só para jutsus que saem da boca. ticks: até o fim do sopro */
export const blow = (player, ticks) => setPose(player, "sopro", ticks)

/** true enquanto as mãos estão nos selos: nenhum outro jutsu pode começar */
export const isSealing = player => poses.get(player.id)?.pose === "selos"
const busy = new Set() // ids dos jogadores num ritual que usa os cliques ou as mãos (as correntes da Kurama)
/** Enquanto estiver ligado, os ataques não viram golpes do combo */
export const setHandsBusy = (id, active) => active ? busy.add(id) : busy.delete(id)
/** true nos selos, no sopro e nesses rituais: os braços estão ocupados */
export const isCasting = player => poses.has(player.id) || busy.has(player.id)

const isAlive = player => (player.getComponent("minecraft:health")?.currentValue ?? 0) > 0

mc.system.runInterval(() => {
    for (const [id, { player, until }] of poses) {
        // no tick "until" os selos ainda valem: é nele que o jutsu sai e troca a pose
        if (player.isValid() && isAlive(player) && mc.system.currentTick <= until) continue
        poses.delete(id)
        if (player.isValid()) player.setProperty(PROPERTY, "none")
    }
})

// A propriedade fica salva: quem saiu do mundo no meio dos selos voltaria neles
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => {
    poses.delete(player.id)
    if (player.getProperty(PROPERTY) !== "none") player.setProperty(PROPERTY, "none")
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => poses.delete(playerId))
