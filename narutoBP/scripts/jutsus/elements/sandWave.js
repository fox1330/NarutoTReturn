import * as mc from "@minecraft/server"
import { addVec, effect, groundAt, sound, up, yawOf } from "./base.js"
import { awayFromWave, closeWave, openWave } from "../../ninja/repel.js"

// O que os jutsus de areia (sand.js) e o Shukaku (boss/shukaku.js) têm em comum: os modelos de areia e a onda que repele.

//-----------------MODELOS------------------------//
// Todos usam as mesmas fases, em fox:fase (animation_controllers/jutsus/areia): ela surge e fica, golpeia, ou some.
export const STRIKE = 1, GONE = 2
export const between = (min, max) => min + Math.random() * (max - min)

// Estes três têm o mesmo nome de um item. Se a entidade usasse o nome do item, o jogo desenharia o ícone na mão.
const SAME_AS_ITEM = ["caixao", "escudo", "onda"]
export const sandType = name => `fox:areia_${SAME_AS_ITEM.includes(name) ? "modelo_" : ""}${name}`

export function spawnSand(dim, name, pos, size = 1, yaw = 0) {
    const sand = dim.spawnEntity(sandType(name), pos)
    if (size !== 1) sand.setProperty("fox:tamanho", Math.min(30, Math.max(0.1, size)))
    sand.teleport(pos, { rotation: { x: 0, y: yaw } })
    return sand
}
export const phase = (sand, value) => { if (sand?.isValid()) sand.setProperty("fox:fase", value) }
export const removeLater = (list, ticks) => mc.system.runTimeout(() => { for (const sand of list) if (sand.isValid()) sand.remove() }, ticks)
/** Desmancha com a animação de sumir */
export function crumble(list, ticks = 12) {
    for (const sand of list) phase(sand, GONE)
    removeLater(list, ticks)
}
export const burst = (dim, pos, size, names) => { for (const [name, scale] of names) effect(dim, `fox:ar_${name}`, pos, size * scale) }

//-----------------A ONDA RADIAL------------------------//
const SECTIONS = 32
const MODEL_WIDTH = 3.7 // largura do modelo no tamanho 1, em blocos

/** A areia se junta em volta de quem vai soltar a onda. Chamado a cada tick, com t a partir de 0 */
export function gatherSand(dim, center, size, t) {
    if (t % 2 === 0) burst(dim, up(center, 0.1), size, [["sobe", 0.7]])
    if (t % 3 === 0) burst(dim, up(center, size * 0.25), size, [["suga", 1], ["suga_nuvem", 0.9]])
    if (t % 4 === 0) burst(dim, up(center, 0.1), size, [["rodeia", 0.6]])
    if (t % 5 === 0) sound(dim, "dig.sand", center, 3, 0.4 + t * 0.02)
}

/**
 * Um anel de areia que brota do chão em volta de start e corre para fora, até radius. Repele os jutsus, as flechas e os itens;
 * quem empurra e fere as pessoas é onFront(reach), chamado a cada tick com até onde a onda já chegou.
 * from: onde o anel nasce. speed: blocos por tick. owner: a entidade que usou
 */
export function* sandRing(dim, start, { owner, radius, speed, from = 2, onFront }) {
    const wave = openWave(dim, up(start, 1), owner.id), thrown = new Set([owner.id]), full = 2 * Math.PI * radius / SECTIONS / MODEL_WIDTH * 1.12
    const sizeAt = reach => Math.min(30, Math.max(0.2, full * (0.2 + 0.8 * reach / radius)))
    /** @type {{ sand: mc.Entity, dir: mc.Vector3, y: number, turn: number, scale: number, on: boolean }[]} */
    const sections = []
    const dunes = []
    const crash = section => { // bateu numa parede, ou chegou ao fim
        section.on = false
        if (!section.sand.isValid()) return
        phase(section.sand, STRIKE)
        removeLater([section.sand], 14)
        burst(dim, up(section.sand.location, 0.4), sizeAt(radius) * 1.6, [["nuvem", 1.1]])
    }
    try {
        for (let i = 0; i < SECTIONS; i++) {
            const a = (i + between(-0.15, 0.15)) / SECTIONS * Math.PI * 2, dir = { x: Math.cos(a), y: 0, z: Math.sin(a) }, p = addVec(start, dir, from)
            const y = groundAt(dim, p, 4, 6) ?? start.y, turn = yawOf(dir) + between(-6, 6), scale = between(0.88, 1.14)
            const sand = spawnSand(dim, "onda", { ...p, y }, sizeAt(from) * scale, turn)
            sand.setProperty("fox:variante", i % 16)
            sections.push({ sand, dir, y, turn, scale, on: true })
        }
        // o chão estoura para todos os lados
        const ground = up(start, 0.25), big = Math.max(1, radius / 12)
        burst(dim, ground, big, [["jorro", 4], ["coroa", 2.6], ["torroes", 2.4], ["fitas", 2.2], ["nuvem", 2.6]])
        burst(dim, ground, radius, [["anel", 0.9], ["onda", 0.75]])
        sound(dim, "mob.warden.dig", start, 4, 0.5)
        sound(dim, "random.explode", start, 3, 0.55)
        sound(dim, "dig.sand", start, 5, 0.35)

        let reach = from
        for (let t = 0; reach < radius; t++) {
            reach = Math.min(radius, reach + speed)
            wave.radius = reach + 0.5
            const size = sizeAt(reach), pace = speed * 20
            sections.forEach((section, i) => {
                if (!section.on) return
                const p = addVec(start, section.dir, reach), ground = groundAt(dim, { ...p, y: section.y }, 4, 7)
                if (!section.sand.isValid() || ground === undefined || ground - section.y > 3.2) return crash(section) // parede alta demais, ou um buraco sem fundo
                section.y += Math.max(-1, Math.min(1.2, ground - section.y)) // sobe e desce sem dar trancos
                const at = { ...p, y: section.y }
                section.sand.setProperty("fox:tamanho", size * section.scale)
                section.sand.teleport(at, { rotation: { x: 0, y: section.turn } })
                const foam = (name, ahead, height, push, lift, scale) =>
                    effect(dim, `fox:ar_${name}`, up(addVec(at, section.dir, ahead * size), height * size), scale * size, { x: section.dir.x * pace * push, y: lift, z: section.dir.z * pace * push })
                if ((t + i) % 3 === 0) foam("espuma", 2.4, 0.5, 1, 1.5, 1.7)
                if ((t + i) % 4 === 1) foam("espuma_graos", 2, 5, 1.1, 3, 1.6)
                if ((t + i) % 8 === 5) burst(dim, up(addVec(at, section.dir, -2 * size), 0.2), size * 1.6, [["poeira", 1]])
                if (dunes.length < 10 && (t * 7 + i * 5) % 41 === 7) dunes.push(spawnSand(dim, "duna", addVec(at, section.dir, -2 * size), between(0.7, 1.1) * Math.min(2, big), Math.random() * 360))
            })
            // flechas, itens caídos e a bijuudama, que o jogo move por impulso
            for (const other of dim.getEntities({ location: start, maxDistance: reach + 1 })) {
                if (thrown.has(other.id) || !(other.typeId === "minecraft:item" || other.hasComponent("minecraft:projectile"))) continue
                thrown.add(other.id)
                const away = awayFromWave(wave, other.location)
                try {
                    other.clearVelocity()
                    other.applyImpulse({ x: away.x * 1.8, y: away.y * 1.8, z: away.z * 1.8 })
                } catch { }
            }
            onFront(reach)
            if (t % 5 === 2) sound(dim, "dig.sand", start, 5, between(0.38, 0.5))
            yield 1
        }
        for (const section of sections) if (section.on) crash(section)
        sound(dim, "random.explode", start, 1.6, 0.45)
    } finally {
        closeWave(wave)
        crumble(sections.filter(({ on }) => on).map(({ sand }) => sand), 13)
        mc.system.runTimeout(() => crumble(dunes, 21), 50) // as marcas ficam mais um pouco
    }
}
