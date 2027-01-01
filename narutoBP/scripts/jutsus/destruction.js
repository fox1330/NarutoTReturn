import * as mc from "@minecraft/server"
import { DESTROY_BLOCKS } from "../ninja/config.js"
import { groundAt, addVec, effect, up } from "./elements/base.js"

// Destruição do cenário pelos jutsus lendários. Tudo é feito aos poucos, sem passar de alguns milésimos por tick.
const MS_PER_TICK = 14 // ms: acima disso a onda espera o próximo tick em vez de travar o jogo
const UNTOUCHABLE = ["bedrock", "barrier", "end_portal", "end_portal_frame", "end_gateway", "portal", "command_block",
    "chain_command_block", "repeating_command_block", "structure_block", "jigsaw", "allow", "deny", "border_block"].map(id => `minecraft:${id}`)
const FILTER = { blockFilter: { excludeTypes: UNTOUCHABLE }, ignoreChunkBoundErrors: true }

// O portão do selo e a dimensão do Kamui não se quebram: o cenário tem de continuar inteiro
export const canDestroy = dim => DESTROY_BLOCKS && mc.world.gameRules.mobGriefing && !dim.id.startsWith("fox:")

// Apaga do piso para cima em um quadrado de 2x2. slash: o máximo que tira abaixo do topo
function dig(dim, x, z, floorY, slash) {
    const top = dim.getTopmostBlock({ x, z })?.location.y
    if (top === undefined) return
    const high = Math.min(top + 3, Math.floor(floorY) + 80, dim.heightRange.max - 1)
    const base = Math.max(Math.min(Math.round(Math.max(floorY, top - slash)), top), dim.heightRange.min + 5)
    if (high >= base) dim.fillBlocks(new mc.BlockVolume({ x, y: base, z }, { x: x + 1, y: high, z: z + 1 }), "minecraft:air", FILTER)
}

/**
 * Onda que abre uma cratera do centro para fora. É um gerador: cada passo é um tick e devolve o raio atual.
 * centro: no nível do chão. speed: blocos por tick.
 */
export function* devastate(dim, center, radius, depth, speed) {
    const rings = Array.from({ length: Math.ceil(radius) + 1 }, () => [])
    const destroy = canDestroy(dim), cx = Math.floor(center.x), cz = Math.floor(center.z)
    if (destroy) for (let x = -Math.ceil(radius); x <= radius; x += 2) for (let z = -Math.ceil(radius); z <= radius; z += 2) {
        const r = Math.hypot(x + 0.5, z + 0.5)
        if (r <= radius) rings[Math.floor(r)].push([x, z, r])
    }
    let ring = 0, i = 0, r = 0
    while (r < radius) {
        const start = Date.now()
        r = Math.min(radius, r + speed)
        while (ring <= r && ring < rings.length) {
            if (i >= rings[ring].length) { ring++; i = 0; continue }
            if (Date.now() - start > MS_PER_TICK) { r = ring; break } // a onda desacelera em vez de travar
            const [x, z, farAway] = rings[ring][i++], f = farAway / radius
            const floorY = center.y - depth * (1 - f * f) + Math.random() * 1.4
            try { dig(dim, cx + x, cz + z, floorY, 60 - 54 * f) } catch { } // chunk não carregado
        }
        yield r
    }
}

//-----------------EXPLOSÃO DE POEIRA------------------------//
// Quando algo enorme bate no chão: uma parede de poeira corre até a borda da área, uma coluna sobe no meio e uma
// nuvem fica no ar por alguns segundos. Corre sozinha, sem segurar o jutsu
const BLAST_TICKS = 44
export function dustBlast(dim, ground, radius) {
    let t = 0
    const id = mc.system.runInterval(() => {
        blastStep(dim, ground, radius, t)
        if (++t >= BLAST_TICKS) mc.system.clearRun(id)
    })
}
function blastStep(dim, ground, radius, t) {
    const spot = (a, r, y) => up(addVec(ground, { x: Math.cos(a), y: 0, z: Math.sin(a) }, r), y), size = Math.max(1, Math.min(4, radius / 12))
    if (t === 0) effect(dim, "fox:im_estouro", up(ground, 1), radius)
    if (t % 2 === 0) {
        const front = radius * Math.min(1, 1 - (1 - (t + 2) / 34) ** 2), points = Math.min(14, 6 + Math.round(front / 5))
        if (t <= 32) for (let i = 0; i < points; i++) effect(dim, "fox:im_rolo", spot(t * 0.9 + i / points * Math.PI * 2, front, 0.4), size)
    }
    if (t % 3 === 0 && t < 27) effect(dim, "fox:im_coluna", up(ground, 0.5), radius)
    if (t % 3 === 1) for (let i = 0; i < 4; i++) effect(dim, "fox:im_nuvem", spot(Math.random() * Math.PI * 2, Math.sqrt(Math.random()) * radius * 0.85, 1), size)
    if (t < 6) effect(dim, "fox:im_lascas", up(ground, 0.8), radius)
}

//-----------------AGLOMERADOS DE BLOCOS------------------------//
// A ordem é a das texturas em render_controllers/jutsus/aglomerado.json
/** @type {[RegExp, number][]} */
const MATERIALS = [
    [/grass|leaves|moss|vine|fern|flower|azalea|bush/, 0], [/dirt|farmland|podzol|mycelium|root|path/, 1],
    [/red_sand/, 4], [/sand/, 3], [/snow|ice/, 5], [/gravel/, 6], [/log|wood|planks|stem|fence|door|crafting|chest/, 7],
    [/terracotta|clay|brick/, 8], [/mud/, 9], [/deepslate|tuff|basalt|blackstone/, 10], [/netherrack|nylium|nether|soul/, 11], [/end_stone|purpur/, 12],
]
const materialOf = typeId => MATERIALS.find(([name]) => name.test(typeId))?.[1] ?? 2 // pedra

function newCluster(dim, pos, material) {
    const blockEntity = dim.spawnEntity("fox:aglomerado", pos)
    blockEntity.setProperty("fox:bloco", material)
    return blockEntity
}

// Arranca um pedaço do chão (raio 1 = 3x3x2, raio 2 = 5x5x3); com quebrar = false ele só aparece, sem abrir buraco. Devolve { bloco, pos, material }, ou undefined se não há chão ali
export function digUpBlock(dim, point, above, below, breakApart = true, radius = 1) {
    const y = groundAt(dim, point, above, below)
    if (y === undefined) return
    const x = Math.floor(point.x), z = Math.floor(point.z)
    const material = materialOf(dim.getBlock({ x, y: y - 1, z })?.typeId ?? "")
    if (breakApart && canDestroy(dim)) try {
        dim.fillBlocks(new mc.BlockVolume({ x: x - radius, y: y - 1 - radius, z: z - radius }, { x: x + radius, y: y, z: z + radius }), "minecraft:air", FILTER)
    } catch { }
    const pos = { x: x + 0.5, y: y - 1, z: z + 0.5 }
    const blockEntity = newCluster(dim, pos, material)
    if (radius > 1) blockEntity.setProperty("fox:grande", true)
    return { blockEntity, pos, material }
}

// Posição de um pedaço no caminho até o alvo: arranca devagar, acelera e gira em volta. f vai de 0 a 1
export function flyTo(from, toward, f, side) {
    const walks = f * f * (0.4 + 0.6 * f), d = addVec(toward, from, -1), farAway = Math.hypot(d.x, d.z) || 1
    const deviation = Math.sin(f * Math.PI) * side
    return { x: from.x + d.x * walks - d.z / farAway * deviation, y: from.y + d.y * walks + Math.sin(f * Math.PI) * 1.5, z: from.z + d.z * walks + d.x / farAway * deviation }
}

// Pedaço arremessado para longe; some sozinho
export function throwDebris(dim, pos, boost, material = 1) {
    try { newCluster(dim, pos, material).applyImpulse(boost) } catch { }
}
