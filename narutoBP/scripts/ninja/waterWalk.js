import * as mc from "@minecraft/server"
import { shove } from "../jutsus/elements/base.js"
import { FIRM_WATER } from "./config.js"
import { isBorn } from "./playerData.js"
import { moveDirection } from "./superJump.js"

// Andar sobre a água: liga e desliga no pergaminho, na aba de movimento dos atributos (attributes.js).
// Debaixo de quem anda, a superfície vira fox:agua_firme: um bloco invisível com a própria água dentro, então nada muda na
// imagem. Quando o jogador se afasta, ele volta a ser água. Só serve água parada: a corrente viraria uma fonte.
// Quem está nadando não é empurrado para cima nem preso embaixo: para subir, segura o pulo com a cabeça fora da água.

const ACTIVE = "fox:andar_agua" // propriedade dinâmica do jogador
const SAVED = "fox:agua_firme" // os blocos firmes de agora: se o mundo fechar, eles são desfeitos na próxima vez
const STAND = 0.85 // a que altura do bloco os pés têm de estar para contar como "em cima" (a água parada vai até 0.89)
const RADIUS = 1.6 // blocos firmes em volta do jogador, e de onde ele vai estar daqui a AHEAD ticks
const AHEAD = [0, 3, 6] // cobre o atraso entre o servidor e a tela
const KEEP = 10 // ticks que um bloco continua firme depois que ninguém mais precisa dele
const MAX_FALL = 0.85 // blocos por tick. Caindo mais rápido, a água continua água, e amortece a queda como sempre
const CLIMB = 0.42 // impulso para sair da água

export const walksOnWater = player => player.getDynamicProperty(ACTIVE) === true
export const setWaterWalking = (player, active) => player.setDynamicProperty(ACTIVE, active || undefined)

/** @type {Map<string, { dim: string, x: number, y: number, z: number, last: number }>} */
const firm = new Map()
const keyOf = (dim, x, y, z) => `${dim} ${x} ${y} ${z}`
const isStillWater = block => block.typeId === "minecraft:water" && block.permutation.getState("liquid_depth") === 0
const isSurface = (dim, x, y, z) => {
    const block = dim.getBlock({ x, y, z })
    return block && isStillWater(block) && dim.getBlock({ x, y: y + 1, z })?.isAir ? block : undefined
}

// Procura a superfície dessa coluna logo abaixo dos pés, e a deixa firme. Devolve true se mudou algum bloco
function support(dim, x, z, top, deep, now) {
    for (let y = top; y >= top - deep && y >= dim.heightRange.min; y--) {
        const key = keyOf(dim.id, x, y, z), known = firm.get(key)
        if (known) {
            known.last = now
            return false
        }
        const block = dim.getBlock({ x, y, z })
        if (!block) return false
        if (block.isAir) continue
        if (!isSurface(dim, x, y, z)) return false
        block.setType(FIRM_WATER)
        firm.set(key, { dim: dim.id, x, y, z, last: now })
        try {
            block.setWaterlogged(true)
        } catch (error) { // sem a água dentro apareceria um buraco: melhor não ter o bloco
            block.setType("minecraft:water")
            firm.delete(key)
            throw error
        }
        return true
    }
    return false
}

const canWalk = player => walksOnWater(player) && isBorn(player) && !player.isFlying && !player.isGliding && !player.isSleeping && !player.isSwimming
    && player.getGameMode() !== mc.GameMode.spectator && !player.getComponent("minecraft:riding")

// Nadando na superfície com o pulo apertado: sobe até os pés saírem da água
function climb(player) {
    if (!player.isInWater || !(player.isJumping || player.inputInfo.getButtonState(mc.InputButton.Jump) === mc.ButtonState.Pressed)) return
    const { dimension: dim, location: { x, y, z } } = player
    if (dim.getBlock(player.getHeadLocation())?.isLiquid !== false) return
    for (let i = 0; i < 3; i++) if (isSurface(dim, Math.floor(x), Math.floor(y) + i, Math.floor(z))) {
        const dir = moveDirection(player)
        return shove(player, dir, dir.x || dir.z ? 0.3 : 0, CLIMB)
    }
}

function follow(player, now) {
    climb(player)
    const { x, y, z } = player.location, speed = player.getVelocity(), dim = player.dimension
    // a queda do super pulo não machuca, então ele pode cair de pé na água de qualquer altura
    if (speed.y < -MAX_FALL && !player.getProperty("fox:super_jump")) return false
    const top = Math.floor(y - STAND), deep = 1 + Math.ceil(Math.max(0, -speed.y) * AHEAD.at(-1)), seen = new Set()
    let changed = false
    for (const ticks of AHEAD) {
        const px = x + speed.x * ticks, pz = z + speed.z * ticks
        for (let cx = Math.floor(px - RADIUS); cx <= px + RADIUS; cx++) for (let cz = Math.floor(pz - RADIUS); cz <= pz + RADIUS; cz++) {
            const key = `${cx} ${cz}`
            if (seen.has(key) || Math.hypot(cx + 0.5 - px, cz + 0.5 - pz) > RADIUS) continue
            seen.add(key)
            if (support(dim, cx, cz, top, deep, now)) changed = true
        }
    }
    return changed
}

// Devolve a água aos blocos que ninguém usa mais
function release(now) {
    let changed = false
    for (const [key, { dim, x, y, z, last }] of firm) {
        if (now - last <= KEEP) continue
        try {
            const block = mc.world.getDimension(dim).getBlock({ x, y, z })
            if (!block) continue // chunk descarregado: tenta de novo depois
            if (block.typeId === FIRM_WATER) block.setType("minecraft:water") // se não for, um jutsu já o trocou
            firm.delete(key)
            changed = true
        } catch { }
    }
    return changed
}

let loaded = false
function load() {
    loaded = true
    for (const [dim, x, y, z] of JSON.parse(String(mc.world.getDynamicProperty(SAVED) ?? "[]"))) firm.set(keyOf(dim, x, y, z), { dim, x, y, z, last: -Infinity })
}

let warned = false
mc.system.runInterval(() => {
    if (!loaded) load()
    const now = mc.system.currentTick
    let changed = false
    for (const player of mc.world.getAllPlayers()) {
        try { if (canWalk(player) && follow(player, now)) changed = true } catch (error) {
            changed = true
            if (!warned) console.warn(`[water walk] ${error}`)
            warned = true
        }
    }
    if (release(now)) changed = true
    if (changed) mc.world.setDynamicProperty(SAVED, firm.size ? JSON.stringify([...firm.values()].map(({ dim, x, y, z }) => [dim, x, y, z])) : undefined)
})
