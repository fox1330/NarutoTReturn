import * as mc from "@minecraft/server"
import { hasSharinganOn } from "./dodge.js"
import { isUnseen } from "./intangible.js"
import { tune } from "./loadBalance.js"
import { heightOf, widthOf } from "./strength.js"

// Sharingan: o chakra dos inimigos aparece em volta do corpo deles, azul nos jogadores e vermelho no resto.
// Só quem está com o sharingan vê. Atrás de uma parede, o brilho é desenhado na frente dela, do tamanho que teria de longe.
const SIGHT = { range: 24, most: 12, every: 4 }
tune(["doujutsu"], { chakra_vision_range: [SIGHT, "range", { max: 64 }] })

const COLORS = { player: { red: 0.25, green: 0.62, blue: 1 }, enemy: { red: 0.9, green: 0.1, blue: 0.08 } }
const ENEMIES = ["monster", "bijuus", "boneco"]
const isEnemy = (target, player) => target.id !== player.id && !isUnseen(target)
    && (target instanceof mc.Player || ENEMIES.some(family => target.matches({ families: [family] }))) && target.hasComponent("minecraft:health")

/** Desenha uma partícula em volta do alvo, só para este jogador. Atrás de uma parede, ela vem para a frente, do tamanho que teria de longe */
export function glow(player, target, particle, color) {
    const eyes = player.getHeadLocation(), { x, y, z } = target.location, height = heightOf(target), width = widthOf(target)
    const d = { x: x - eyes.x, y: y + height / 2 - eyes.y, z: z - eyes.z }, far = Math.hypot(d.x, d.y, d.z)
    if (far < 1) return
    const dir = { x: d.x / far, y: d.y / far, z: d.z / far }
    const wall = player.dimension.getBlockFromRay(eyes, dir, { maxDistance: far, includePassableBlocks: false })
    let at = far, scale = 1
    if (wall) {
        const { x: bx, y: by, z: bz } = wall.block.location
        at = Math.max(1.2, Math.hypot(bx + 0.5 - eyes.x, by + 0.5 - eyes.y, bz + 0.5 - eyes.z) - 1) // um pouco antes do bloco
        if (at >= far) at = far
        scale = at / far
    }
    const vars = new mc.MolangVariableMap()
    vars.setFloat("variable.tam", height * scale)
    vars.setFloat("variable.larg", width * scale)
    vars.setFloat("variable.raso", wall ? 0.35 : 1) // na parede, o brilho é chato, para não entrar nela
    if (color) vars.setColorRGB("variable.cor", color)
    player.spawnParticle(particle, { x: eyes.x + dir.x * at, y: eyes.y + dir.y * at, z: eyes.z + dir.z * at }, vars)
}

mc.system.runInterval(() => {
    if (!SIGHT.range) return
    for (const player of mc.world.getAllPlayers()) {
        if (!hasSharinganOn(player)) continue
        const found = player.dimension.getEntities({ location: player.location, maxDistance: SIGHT.range, closest: 40 }).filter(target => isEnemy(target, player))
        for (const target of found.slice(0, SIGHT.most)) try { glow(player, target, "fox:sh_chakra", target instanceof mc.Player ? COLORS.player : COLORS.enemy) } catch { } // pode sumir ou estar em chunk não carregado
    }
}, SIGHT.every)
