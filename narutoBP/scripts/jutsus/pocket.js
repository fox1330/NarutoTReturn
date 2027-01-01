import * as mc from "@minecraft/server"
import { effect, sound, up } from "./elements/base.js"
import { mangekyouOf } from "../ninja/playerData.js"
import { createPlace, readReturn, saveReturn } from "../ninja/places.js"
import { msg, t } from "../ninja/text.js"

// A outra dimensão do Kamui (dimensions/kamui.json): blocos cinza de alturas diferentes, num vazio preto sem fim.
// É construída sozinha na primeira vez, e consertada toda vez que é usada. Bichos ficam lá; jogadores voltam sozinhos
// para onde estavam. Quem entrou por vontade própria (selfKamui.js) fica até usar o Kamui de novo.
const CENTER = { x: 8, y: 64, z: 8 }
const FLAT = 20, SIZE = 44, CEILING = 46 // raio da parte baixa, onde se anda; metade do lado do vazio preto; altura dele
const RETURN = "fox:kamui_volta" // onde o jogador estava, gravado nele: vale mesmo se ele sair do mundo lá dentro

export const POCKET = { seconds: 20 }
const now = () => mc.system.currentTick
const at = (x, y, z) => ({ x: CENTER.x + x, y: CENTER.y + y, z: CENTER.z + z })

//-----------------CONSTRUÇÃO------------------------//
// Sorteio que dá sempre o mesmo resultado, para o lugar ser igual quando é consertado
const random = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v) }

function* build(fill) {
    const S = SIZE + 1
    // a caixa preta: chão, teto e paredes
    fill(at(-S, -9, -S), at(S, -9, S), "black_concrete")
    fill(at(-S, CEILING, -S), at(S, CEILING, S), "black_concrete")
    for (const side of [-S, S]) {
        for (let y = -8; y < CEILING; y += 18) {
            const top = Math.min(y + 17, CEILING - 1)
            fill(at(side, y, -S), at(side, top, S), "black_concrete")
            fill(at(-S, y, side), at(S, top, side), "black_concrete")
        }
        yield
    }
    // faixas de larguras diferentes, cortadas em blocos de comprimentos diferentes
    for (let x = -SIZE, i = 0; x <= SIZE; i++) {
        const x2 = Math.min(SIZE, x + 4 + Math.floor(random(i, 1) * 5))
        for (let z = -SIZE, j = 0; z <= SIZE; j++) {
            const z2 = Math.min(SIZE, z + 4 + Math.floor(random(i, j + 2) * 8))
            const far = Math.hypot((x + x2) / 2, (z + z2) / 2), luck = random(i + 9, j)
            // perto do meio dá para subir de um bloco no outro; em volta eles viram torres que fecham o lugar
            const height = far < 6 ? 0 : far < FLAT ? Math.floor(luck * 3) : Math.round(6 + (far - FLAT) * 0.55 + luck * 12)
            fill(at(x, -8, z), at(x2, CEILING - 1, z2), "air")
            fill(at(x, -8, z), at(x2, height - 2, z2), "gray_concrete")
            fill(at(x, height - 1, z), at(x2, height - 1, z2), luck > 0.45 ? "light_gray_concrete" : "smooth_stone")
            if (far < FLAT + 14) fill(at(x + 2, height + 3, z + 2), at(x + 2, height + 3, z + 2), "light_block_15")
            z = z2 + 1
            yield
        }
        x = x2 + 1
    }
}
const place = createPlace({ id: "kamui", min: at(-SIZE - 1, -9, -SIZE - 1), max: at(SIZE + 1, CEILING, SIZE + 1), version: 1, build, fog: "nevoa_kamui" })
export const openPocket = place.open, pocketReady = place.ready, insidePocket = place.contains

//-----------------IDA E VOLTA------------------------//
const away = new Map() // id do jogador -> { until, sentAt, own }

/** Manda o alvo para a ilha. own: ele mesmo quis entrar. false se não deu */
export function sendToPocket(target, own = false) {
    if (!pocketReady()) return false
    const angle = Math.random() * Math.PI * 2
    const player = target instanceof mc.Player
    try {
        if (player && !insidePocket(target)) saveReturn(target, RETURN, { own })
        target.teleport(at(0.5 + Math.cos(angle) * 4, 2.1, 0.5 + Math.sin(angle) * 4), { dimension: place.dimension() })
    } catch (error) {
        console.warn(`[pocket] ${error}`)
        if (player) target.setDynamicProperty(RETURN, undefined)
        return false
    }
    place.touch()
    if (player) away.set(target.id, { sentAt: now(), until: own ? Infinity : now() + POCKET.seconds * 20, own })
    return true
}

/** true se ele entrou sozinho e pode sair quando quiser */
export const ownTrip = player => !!away.get(player.id)?.own && insidePocket(player)

export { bringBack as leavePocket }
function bringBack(player) {
    const { location, rotation, dimension } = readReturn(player, RETURN)
    player.teleport(location, { dimension, rotation })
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
    if (!trip) away.set(player.id, trip = { sentAt: now(), until: now() + POCKET.seconds * 20, own: readReturn(player, RETURN).own }) // voltou ao mundo lá dentro
    // sem o olho ele não teria como sair: passa a valer o tempo de quem está preso
    if (trip.own) trip.until = mangekyouOf(player) === "obito" ? Infinity : Math.min(trip.until, now() + POCKET.seconds * 20)
    if (player.getComponent("minecraft:health").currentValue <= 0) return
    if (!insidePocket(player)) {
        // a troca de dimensão demora um pouco; depois disso, ele saiu de outro jeito
        if (now() - trip.sentAt < 200) return
        away.delete(player.id)
        return player.setDynamicProperty(RETURN, undefined)
    }
    place.touch()
    const missing = Math.ceil((trip.until - now()) / 20)
    if (missing <= 0) return bringBack(player)
    player.onScreenDisplay.setActionBar(msg("§5", trip.until === Infinity ? t("kamui.leave") : t("kamui.trapped", missing)))
}

mc.system.runInterval(() => {
    for (const player of mc.world.getAllPlayers()) {
        try { watch(player) } catch (error) { console.warn(`[pocket] ${error}`) }
    }
}, 10)

// Quem morre lá dentro renasce no lugar de sempre, e o que caiu volta para onde ele tinha sido pego
mc.world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    if (!deadEntity.isValid() || !insidePocket(deadEntity)) return
    const back = readReturn(/** @type {mc.Player} */ (deadEntity), RETURN), { location, dimension } = deadEntity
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
