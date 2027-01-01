import * as mc from "@minecraft/server"
import { FIRM_WATER } from "../../ninja/config.js"
import { effect, up } from "./base.js"

// O que os jutsus de terra (earth.js e earthAttacks.js) têm em comum: os modelos de rocha e os blocos que voltam a ser o que eram.

//-----------------MODELOS------------------------//
// fox:terra_*: usam fox:fase como os de areia (sandWave.js), e podem voltar do golpe para a pose normal (animation_controllers/jutsus/terra)
export const IDLE = 0
export function spawnEarth(dim, name, pos, size = 1, yaw = 0) {
    const shape = dim.spawnEntity(`fox:terra_${name}`, pos)
    shape.setProperty("fox:tamanho", Math.min(30, Math.max(0.1, size)))
    shape.teleport(pos, { rotation: { x: 0, y: yaw } })
    return shape
}
export const dust = (dim, pos, size, names) => { for (const [name, scale] of names) effect(dim, `fox:do_${name}`, pos, size * scale) }
/** O chão racha e solta pedra e poeira onde algo sai dele */
export const breakGround = (dim, pos, size) => dust(dim, up(pos, 0.06), size, [["rachadura", 1.5], ["coroa", 0.7], ["torroes", 0.8], ["nuvem", 0.8]])

//-----------------BLOCOS PROVISÓRIOS------------------------//
// A lista fica salva no mundo: se ele fechar antes da hora, os blocos voltam na próxima vez
const KEY = "fox:muralha_"
const OLD_WALL = "minecraft:packed_mud" // como era até a muralha ganhar modelo próprio
const states = new Map() // chave -> as permutações de antes, que o texto salvo não guarda
let count = 0

/** Lista nova de blocos provisórios. put troca um bloco e anota o que havia ali */
export function newPatch(dim, owner) {
    const key = `${KEY}${Date.now()}_${count++}_${owner.id}`, cells = [], before = new Map()
    states.set(key, before)
    return {
        key, cells,
        put(block, typeId) {
            if (block.typeId === FIRM_WATER) block.setType("minecraft:water") // não pode voltar como bloco firme
            const { x, y, z } = block.location
            cells.push([x, y, z, block.typeId, typeId])
            before.set(`${x},${y},${z}`, block.permutation)
            mc.world.setDynamicProperty(key, JSON.stringify({ d: dim.id, b: cells }))
            block.setType(typeId)
        },
        standing: () => cells.filter(([x, y, z, , placed]) => dim.getBlock({ x, y, z })?.typeId === placed),
        undo: () => undoPatch(key),
    }
}

function undoPatch(key) {
    const saved = mc.world.getDynamicProperty(key)
    if (saved === undefined) return
    const { d, b } = JSON.parse(String(saved)), dim = mc.world.getDimension(d), before = states.get(key)
    const remaining = b.filter(([x, y, z, was, placed = OLD_WALL]) => {
        try {
            const block = dim.getBlock({ x, y, z })
            if (!block) return true
            if (block.typeId !== placed) return false // alguém quebrou ou trocou
            const state = before?.get(`${x},${y},${z}`)
            if (state) block.setPermutation(state)
            else block.setType(was || "minecraft:air")
            return false
        } catch { return true } // chunk descarregado
    })
    mc.world.setDynamicProperty(key, remaining.length ? JSON.stringify({ d, b: remaining }) : undefined)
    if (remaining.length) mc.system.runTimeout(() => undoPatch(key), 100)
    else states.delete(key)
}
mc.system.run(() => {
    for (const key of mc.world.getDynamicPropertyIds()) if (key.startsWith(KEY)) undoPatch(key)
})
// um modelo que ficou no mundo sem o jutsu dele, porque o mundo fechou no meio
mc.world.afterEvents.entityLoad.subscribe(({ entity }) => {
    if (entity.isValid() && entity.typeId.startsWith("fox:terra_")) entity.remove()
})
