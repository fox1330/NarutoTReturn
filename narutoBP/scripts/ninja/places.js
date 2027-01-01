import * as mc from "@minecraft/server"

// Lugares com dimensão própria (dimensions/): a do Kamui (jutsus/pocket.js) e a do portão do selo (ninja/sealGate.js).
// A dimensão nasce vazia. O lugar é construído na primeira vez e consertado aos poucos toda vez que é aberto.
// Também guarda de onde cada jogador saiu, para ele voltar ao ponto certo mesmo se fechar o mundo lá dentro.

const places = []
const now = () => mc.system.currentTick

/**
 * id: a dimensão, sem "fox:". min e max: os cantos do lugar. version: mude quando a construção mudar, para refazê-la.
 * build: função geradora que recebe fill(from, to, block) e dá um yield de vez em quando, para não travar o jogo.
 * fog (opcional): névoa de quem está lá dentro. idle: ticks sem ninguém até o lugar ser descarregado.
 */
export function createPlace({ id, min, max, version, build, fog, idle = 600 }) {
    const area = `fox_${id}`, built = `fox:feito_${id}`, dimension = () => mc.world.getDimension(`fox:${id}`)
    let state = "closed", lastUse = 0 // closed, loading, building ou ready

    function* construct(first) {
        const dim = dimension()
        const fill = (from, to, block) => dim.fillBlocks(new mc.BlockVolume(from, to), block instanceof mc.BlockPermutation ? block : block.includes(":") ? block : `minecraft:${block}`)
        try {
            yield* build(fill, dim)
            if (first) mc.world.setDynamicProperty(built, version)
            state = state === "closed" ? state : "ready"
        } catch (error) {
            console.warn(`[${id}] ${error}`)
            if (first) state = "loading" // tenta de novo
        }
    }
    const corners = [min.x, max.x].flatMap(x => [min.z, max.z].map(z => ({ x, y: min.y, z })))
    const middle = { x: Math.floor((min.x + max.x) / 2), y: min.y, z: Math.floor((min.z + max.z) / 2) }

    const place = {
        id, dimension,
        ready: () => state === "ready",
        /** Carrega o lugar. Chamado antes de alguém precisar dele, porque o jogo leva um instante para isso */
        open() {
            lastUse = now()
            if (state !== "closed") return
            state = "loading"
            try { dimension().runCommand(`tickingarea add ${min.x} 0 ${min.z} ${max.x} 0 ${max.z} ${area}`) } catch { } // já existe
        },
        touch() { lastUse = now() },
        contains(entity) { return entity.dimension.id === `fox:${id}` },
        keep() {
            if (state === "loading") {
                const dim = dimension()
                if ([...corners, middle].some(pos => !dim.getBlock(pos))) return
                const first = mc.world.getDynamicProperty(built) !== version
                state = first ? "building" : "ready"
                mc.system.runJob(construct(first))
            } else if (state === "ready" && now() - lastUse > idle) {
                state = "closed"
                try { dimension().runCommand(`tickingarea remove ${area}`) } catch { }
            }
        },
        close() { try { dimension().runCommand(`tickingarea remove ${area}`) } catch { } },
        fog: fog && { id: `fox:${fog}`, tag: `fox_${id}` },
    }
    places.push(place)
    return place
}
mc.system.run(() => { for (const place of places) place.close() }) // sobra de um mundo fechado no meio

//-----------------DE ONDE ELE SAIU------------------------//
/** Guarda no jogador onde ele está. extra: o que mais precisar voltar junto */
export function saveReturn(player, key, extra) {
    const { x, y, z } = player.location, { x: pitch, y: yaw } = player.getRotation()
    player.setDynamicProperty(key, JSON.stringify({ dim: player.dimension.id, x, y, z, pitch, yaw, ...extra }))
}
export function readReturn(player, key) {
    const saved = player.getDynamicProperty(key)
    if (typeof saved !== "string") return
    const { dim, pitch = 0, yaw = 0, x, y, z, ...extra } = JSON.parse(saved)
    return { ...extra, location: { x, y, z }, rotation: { x: pitch, y: yaw }, dimension: mc.world.getDimension(dim) }
}

//-----------------NÉVOA------------------------//
const inFog = new Map() // id do jogador -> a névoa do lugar em que ele está
function updateFog(player) {
    const fog = places.find(place => place.contains(player))?.fog, before = inFog.get(player.id)
    if (fog === before) return
    if (before) player.runCommand(`fog @s remove ${before.tag}`)
    if (fog) player.runCommand(`fog @s push ${fog.id} ${fog.tag}`)
    inFog.set(player.id, fog)
}
// a névoa fica salva no jogador: quem saiu do mundo lá dentro entra sem ela, e ela é posta de novo se ainda valer
mc.world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
    if (!initialSpawn) return
    inFog.delete(player.id)
    for (const { fog } of places) if (fog) try { player.runCommand(`fog @s remove ${fog.tag}`) } catch { }
})
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => inFog.delete(playerId))

mc.system.runInterval(() => {
    for (const place of places) try { place.keep() } catch (error) { console.warn(`[${place.id}] ${error}`) }
    for (const player of mc.world.getAllPlayers()) try { updateFog(player) } catch { }
}, 10)
