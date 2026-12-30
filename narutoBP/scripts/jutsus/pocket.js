import * as mc from "@minecraft/server"
import { effect, sound, up } from "./elements/base.js"
import { mangekyouOf } from "../ninja/playerData.js"
import { msg, t } from "../ninja/text.js"

// A outra dimensão do Kamui: uma ilha fechada, muito longe de tudo no End. É construída sozinha na primeira vez,
// e consertada toda vez que é usada. Bichos ficam lá; jogadores voltam sozinhos para onde estavam.
// Quem entrou por vontade própria (selfKamui.js) fica até usar o Kamui de novo.
const CENTER = { x: 30008, y: 200, z: 30008 }
const RADIUS = 21, WALL = 24 // raio da ilha, e altura da barreira invisível em volta
const AREA = "fox_kamui"
const RETURN = "fox:kamui_volta" // onde o jogador estava, gravado nele: vale mesmo se ele sair do mundo lá dentro
const PILLARS = [[-13, -9, 7], [-6, -15, 11], [9, -13, 5], [15, -3, 9], [12, 10, 13], [1, 16, 6], [-12, 11, 10]] // x, z, altura

export const POCKET = { seconds: 20 }
const theEnd = () => mc.world.getDimension("the_end")
const now = () => mc.system.currentTick
const at = (x, y, z) => ({ x: CENTER.x + x, y: CENTER.y + y, z: CENTER.z + z })

export function insidePocket(entity) {
    const { x, y, z } = entity.location
    return entity.dimension.id === theEnd().id && Math.hypot(x - CENTER.x, z - CENTER.z) < RADIUS + 6 && Math.abs(y - CENTER.y) < WALL + 10
}

//-----------------CONSTRUÇÃO------------------------//
let state = "closed", lastUse = 0 // closed, loading ou ready

function build(dim) {
    const fill = (from, to, block) => dim.fillBlocks(new mc.BlockVolume(from, to), `minecraft:${block}`)
    for (let z = -RADIUS; z <= RADIUS; z++) {
        const half = Math.floor(Math.sqrt(RADIUS * RADIUS - z * z))
        fill(at(-half, -2, z), at(half, -2, z), "barrier") // quem cavar o chão não cai no vazio
        fill(at(-half, -1, z), at(half, -1, z), z % 7 === 0 ? "amethyst_block" : "blackstone")
        for (const side of [-1, 1]) fill(at(side * (half + 1), -1, z), at(side * (half + 1), WALL, z), "barrier")
    }
    for (let x = -RADIUS - 1; x <= RADIUS + 1; x++) {
        const half = Math.abs(x) > RADIUS ? 0 : Math.floor(Math.sqrt(RADIUS * RADIUS - x * x))
        for (const side of [-1, 1]) fill(at(x, -1, side * (half + 1)), at(x, WALL, side * (half + 1)), "barrier")
    }
    for (const [x, z, height] of PILLARS) {
        fill(at(x - 1, 0, z - 1), at(x + 1, height - 1, z + 1), "polished_blackstone_bricks")
        fill(at(x, height, z), at(x, height, z), "sea_lantern")
    }
    fill(at(0, -1, 0), at(0, -1, 0), "sea_lantern")
}

/** Carrega a ilha. Chamado antes de alguém precisar dela, porque o jogo leva um instante para gerar o lugar */
export function openPocket() {
    lastUse = now()
    if (state !== "closed") return
    state = "loading"
    const { x, z } = CENTER, r = RADIUS + 2
    try { theEnd().runCommand(`tickingarea add ${x - r} 0 ${z - r} ${x + r} 0 ${z + r} ${AREA}`) } catch { } // já existe
}
export const pocketReady = () => state === "ready"

function keepPocket() {
    const dim = theEnd()
    if (state === "loading") {
        try {
            const r = RADIUS + 1
            if ([[0, 0], [-r, -r], [-r, r], [r, -r], [r, r]].some(([x, z]) => !dim.getBlock(at(x, 0, z)))) return
            build(dim)
            state = "ready"
        } catch (error) {
            console.warn(`[pocket] ${error}`) // ainda gerando: tenta de novo
        }
    } else if (state === "ready" && now() - lastUse > 600) {
        state = "closed"
        try { dim.runCommand(`tickingarea remove ${AREA}`) } catch { }
    }
}
mc.system.run(() => { try { theEnd().runCommand(`tickingarea remove ${AREA}`) } catch { } }) // sobra de um mundo fechado no meio

//-----------------IDA E VOLTA------------------------//
const away = new Map() // id do jogador -> { until, sentAt, own }

/** Manda o alvo para a ilha. own: ele mesmo quis entrar. false se não deu */
export function sendToPocket(target, own = false) {
    if (!pocketReady()) return false
    const { x, y, z } = target.location, from = target.dimension.id, angle = Math.random() * Math.PI * 2
    const player = target instanceof mc.Player
    try {
        if (player && !insidePocket(target)) target.setDynamicProperty(RETURN, JSON.stringify({ dim: from, x, y, z, own }))
        target.teleport({ x: CENTER.x + 0.5 + Math.cos(angle) * 5, y: CENTER.y + 0.1, z: CENTER.z + 0.5 + Math.sin(angle) * 5 }, { dimension: theEnd() })
    } catch (error) {
        console.warn(`[pocket] ${error}`)
        if (player) target.setDynamicProperty(RETURN, undefined)
        return false
    }
    lastUse = now()
    if (player) away.set(target.id, { sentAt: now(), until: own ? Infinity : now() + POCKET.seconds * 20, own })
    return true
}

/** true se ele entrou sozinho e pode sair quando quiser */
export const ownTrip = player => !!away.get(player.id)?.own && insidePocket(player)

function readReturn(player) {
    const saved = player.getDynamicProperty(RETURN)
    if (typeof saved !== "string") return
    const { dim, own, ...location } = JSON.parse(saved)
    return { own, location, dimension: mc.world.getDimension(dim) }
}

export { bringBack as leavePocket }
function bringBack(player) {
    const { location, dimension } = readReturn(player)
    player.teleport(location, { dimension })
    away.delete(player.id)
    player.setDynamicProperty(RETURN, undefined)
    mc.system.runTimeout(() => {
        effect(dimension, "fox:mk_engole", up(location, 1), 1.4)
        sound(dimension, "mob.endermen.portal", location, 1.2, 0.6)
    }, 5)
}

function watch(player) {
    if (player.getDynamicProperty(RETURN) === undefined) return
    let trip = away.get(player.id)
    if (!trip) away.set(player.id, trip = { sentAt: now(), until: now() + POCKET.seconds * 20, own: readReturn(player).own }) // voltou ao mundo lá dentro
    // sem o olho ele não teria como sair: passa a valer o tempo de quem está preso
    if (trip.own) trip.until = mangekyouOf(player) === "obito" ? Infinity : Math.min(trip.until, now() + POCKET.seconds * 20)
    if (player.getComponent("minecraft:health").currentValue <= 0) return
    if (!insidePocket(player)) {
        // a troca de dimensão demora um pouco; depois disso, ele saiu de outro jeito
        if (now() - trip.sentAt < 200) return
        away.delete(player.id)
        return player.setDynamicProperty(RETURN, undefined)
    }
    lastUse = now()
    const missing = Math.ceil((trip.until - now()) / 20)
    if (missing <= 0) return bringBack(player)
    player.onScreenDisplay.setActionBar(msg("§5", trip.until === Infinity ? t("kamui.leave") : t("kamui.trapped", missing)))
}

mc.system.runInterval(() => {
    keepPocket()
    for (const player of mc.world.getAllPlayers()) {
        try { watch(player) } catch (error) { console.warn(`[pocket] ${error}`) }
    }
}, 10)

// Quem morre lá dentro renasce no lugar de sempre, e o que caiu volta para onde ele tinha sido pego
mc.world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    if (!deadEntity.isValid() || !insidePocket(deadEntity)) return
    const back = readReturn(/** @type {mc.Player} */ (deadEntity)), { location, dimension } = deadEntity
    if (!back) return
    mc.system.runTimeout(() => {
        for (const item of dimension.getEntities({ type: "minecraft:item", location, maxDistance: 6 })) {
            try { item.teleport(back.location, { dimension: back.dimension }) } catch { } // lugar não carregado: fica na ilha
        }
    }, 3)
}, { entityTypes: ["minecraft:player"] })
mc.world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    if (initialSpawn) return
    away.delete(player.id)
    player.setDynamicProperty(RETURN, undefined)
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => away.delete(playerId))
