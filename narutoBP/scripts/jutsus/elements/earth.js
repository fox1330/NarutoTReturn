import * as mc from "@minecraft/server"
import { targetsIn, groundAt, up, effect, force, shove, hurt, frontOf, yawOf, paralyze, normalize, aimPoint, register, sound, addVec, shakeCamera, endedAbsorbed } from "./base.js"
import { breakGround, dust, newPatch, spawnEarth } from "./earthShapes.js"
import { between, crumble } from "./sandWave.js"
import { fail } from "../../ninja/text.js"

// Os jutsus de terra que ficam no lugar. Os que atacam quem está longe ficam em earthAttacks.js.

//-----------------DORYUUHEKI: A MURALHA------------------------//
// O que se vê são trechos de rocha (fox:terra_muralha). Quem segura golpes e pessoas é um bloco invisível, que dá para quebrar
const WALL = { width: 7, height: 4, distanceBetween: 3, seconds: 12, blockEntity: "fox:muralha_terra" }
const MODEL = { width: 2, height: 4.2 } // medidas do modelo no tamanho 1, em blocos
const PLANTS = ["minecraft:short_grass", "minecraft:fern", "minecraft:deadbush", "minecraft:snow_layer"]

register({
    item: "jutsu_doryuheki",
    settings: { width: [WALL, "width", { min: 1, max: 31, integer: true }], height: [WALL, "height", { min: 1, max: 20, integer: true }],
        duration_seconds: [WALL, "seconds", { min: 1, max: 300, integer: true }] },
    cost: 30, cooldown: 14, gesture: "chao",
    *execute(player) {
        yield 2
        const dim = player.dimension, front = frontOf(player), side = { x: -front.z, y: 0, z: front.x }, yaw = yawOf(front)
        const middle = addVec(player.location, front, WALL.distanceBetween)
        const columns = new Map()
        for (let i = -WALL.width / 2 + 0.25; i < WALL.width / 2; i += 0.5) {
            const p = addVec(middle, side, i), x = Math.floor(p.x), z = Math.floor(p.z)
            const y = columns.has(`${x},${z}`) ? undefined : groundAt(dim, { x: x + 0.5, y: middle.y, z: z + 0.5 }, 2.5, 5)
            if (y !== undefined) columns.set(`${x},${z}`, { x, y, z, high: Math.abs(i) > WALL.width / 2 - 1 ? WALL.height - 1 : WALL.height })
        }
        // tira todo mundo do caminho, para ninguém ficar preso dentro da parede
        for (const target of targetsIn(player, dim, middle, WALL.width / 2 + 1)) {
            const outward = addVec(target.location, middle, -1), inFront = outward.x * front.x + outward.z * front.z
            if (Math.abs(inFront) < 1.5) shove(target, front, 1.5, 0.35)
        }
        sound(dim, "mob.irongolem.crack", middle, 2, 0.6)
        sound(dim, "mob.warden.dig", middle, 2, 0.8)
        shakeCamera(player, 0.6, 0.6)

        // os trechos brotam do meio para as pontas
        const size = WALL.height / MODEL.height, count = Math.max(1, Math.round(WALL.width / (MODEL.width * size))), step = WALL.width / count
        /** @type {{ rock: mc.Entity, pos: mc.Vector3 }[]} */
        const sections = []
        // o chão de cada trecho é medido antes: depois os próprios blocos da muralha estariam no caminho
        const places = Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * step).sort((a, b) => Math.abs(a) - Math.abs(b)).map(far => {
            const p = addVec(middle, side, far), y = groundAt(dim, p, 2.5, 5)
            return y === undefined ? undefined : { ...p, y }
        })
        const patch = newPatch(dim, player)
        try {
            for (let level = 0; level < Math.max(WALL.height, count); level++) {
                const pos = places[level]
                if (pos) {
                    const edge = count > 2 && level >= count - 2
                    sections.push({ rock: spawnEarth(dim, "muralha", pos, size * (edge ? 0.84 : between(0.97, 1.06)), yaw + (level % 2 ? 180 : 0) + between(-4, 4)), pos })
                    breakGround(dim, pos, size * 1.3)
                    dust(dim, up(pos, 0.2), size, [["jorro", 1.5], ["poeira", 1.3]])
                }
                for (const { x, y, z, high } of columns.values()) {
                    const block = level < high && dim.getBlock({ x, y: y + level, z })
                    if (block && (block.isAir || PLANTS.includes(block.typeId))) patch.put(block, WALL.blockEntity)
                }
                sound(dim, "dig.stone", middle, 2, 0.6 + level * 0.1)
                yield 2
            }
        } finally {
            // vale mesmo se o jogador morrer ou sair com a muralha subindo
            standGuard(dim, patch, sections, endedAbsorbed() ? 1 : WALL.seconds * 20)
        }
    },
})

// A muralha de pé: o trecho que perde metade dos blocos desaba sozinho, e no fim desce tudo
function standGuard(dim, patch, sections, ticks) {
    const wholeOf = pos => patch.cells.filter(([x, , z]) => Math.hypot(x + 0.5 - pos.x, z + 0.5 - pos.z) < 1.4)
    const watched = sections.map(section => ({ ...section, cells: wholeOf(section.pos) }))
    const fall = ({ rock, pos }) => {
        if (!rock.isValid()) return
        dust(dim, up(pos, 0.3), 1.3, [["torroes", 1], ["nuvem", 1.1], ["poeira", 1.4]])
        sound(dim, "mob.irongolem.crack", pos, 1.5, 0.8)
        crumble([rock], 13)
    }
    let t = 0
    const interval = mc.system.runInterval(() => {
        t += 5
        if (t >= ticks) {
            mc.system.clearRun(interval)
            watched.forEach(fall)
            return patch.undo()
        }
        try {
            for (const section of watched) if (section.rock.isValid() && section.cells.length) {
                const standing = section.cells.filter(([x, y, z]) => dim.getBlock({ x, y, z })?.typeId !== "minecraft:air").length
                if (standing < section.cells.length / 2) fall(section)
            }
        } catch { } // chunk descarregado
    }, 5)
}

//-----------------DORYUUSOU: A FILEIRA DE LANÇAS------------------------//
const SPIKES = { damage: 6, count: 9, spacing: 1.5, radius: 1.6 }
const SPIKE_TICKS = 30
register({
    item: "jutsu_doryuso",
    settings: { damage: [SPIKES, "damage"], spike_count: [SPIKES, "count", { min: 1, max: 40, integer: true }], radius: [SPIKES, "radius", { min: 0.5, max: 10 }] },
    cost: 35, cooldown: 6, gesture: "chao",
    *execute(player) {
        yield 2
        const dim = player.dimension, dir = frontOf(player), side = { x: -dir.z, y: 0, z: dir.x }, hitTargets = new Set()
        let pos = addVec(player.location, dir, 0.8)
        for (let i = 0; i < SPIKES.count; i++) {
            pos = addVec(pos, dir, SPIKES.spacing)
            const y = groundAt(dim, pos, 2.5, 4)
            if (y === undefined) return // abismo ou parede alta: a fileira acaba ali
            pos = { ...pos, y }
            // crescem conforme avançam, de um lado e do outro da linha
            const size = 0.7 + 0.45 * i / Math.max(1, SPIKES.count - 1), place = addVec(pos, side, (i % 2 ? 0.35 : -0.35) * size)
            const spike = spawnEarth(dim, "lanca", place, size * between(0.92, 1.1), yawOf(dir) + between(-16, 16))
            mc.system.runTimeout(() => crumble([spike], 9), SPIKE_TICKS) // vale mesmo se o jogador sair
            dust(dim, up(place, 0.06), size, [["rachadura", 1.5], ["coroa", 0.75], ["torroes", 1], ["nuvem", 0.8]])
            if (i % 2 === 0) dust(dim, up(place, 0.1), size, [["jorro", 1.3]])
            sound(dim, "mob.irongolem.crack", pos, 1.2, 0.8 + i * 0.05)
            sound(dim, "dig.stone", pos, 1.5, 0.55)
            if (i % 3 === 0) shakeCamera(player, 0.35, 0.3)
            for (const target of targetsIn(player, dim, up(pos, 0.8), SPIKES.radius)) {
                if (hitTargets.has(target.id)) continue
                hitTargets.add(target.id)
                hurt(player, target, SPIKES.damage)
                shove(target, dir, 0.4, 0.8)
            }
            yield 2
        }
    },
})

//-----------------YOMI NUMA: O PÂNTANO------------------------//
// Abre onde a mira aponta. Prende e puxa para baixo quem está nele
const SWAMP = { damage: 0.9, radius: 5, ticks: 140, reach: 24 }
register({
    item: "jutsu_yominuma",
    settings: { damage_per_second: [SWAMP, "damage"], radius: [SWAMP, "radius", { min: 1, max: 20 }], duration_seconds: [SWAMP, "ticks", { min: 0.5, max: 60, x: 20 }],
        range: [SWAMP, "reach", { min: 2, max: 100 }] },
    cost: 45, cooldown: 14, gesture: "chao",
    prepare(player) {
        const aim = aimPoint(player, SWAMP.reach)
        const y = groundAt(player.dimension, aim, 1.5, 12)
        return y === undefined ? fail("aim_ground") : { ...aim, y }
    },
    *execute(player, center) {
        yield 2
        const dim = player.dimension, { radius } = SWAMP
        const around = r => { const a = Math.random() * Math.PI * 2; return addVec(center, { x: Math.cos(a), y: 0, z: Math.sin(a) }, r) }
        sound(dim, "mob.warden.dig", center, 1.5, 1.2)
        sound(dim, "mob.irongolem.crack", center, 2, 0.5)
        shakeCamera(player, 0.3, 0.8)
        const swamp = spawnEarth(dim, "pantano", center, radius / 1.86, Math.random() * 360) // o modelo tem 1,86 de raio
        try {
            dust(dim, up(center, 0.1), radius, [["onda", 0.9], ["coroa", 0.9]])
            for (let i = 0; i < 6; i++) dust(dim, up(around(radius), 0.2), 1.2, [["torroes", 1], ["nuvem", 0.9]])
            for (let t = 0; t < SWAMP.ticks; t++) {
                if (t % 4 === 0) effect(dim, "fox:te_bolha", up(center, 0.25), radius)
                if (t % 9 === 0) effect(dim, "fox:te_respingo", up(around(Math.sqrt(Math.random()) * radius * 0.8), 0.25), between(0.7, 1.3))
                if (t % 14 === 0) dust(dim, up(around(radius), 0.1), 1, [["poeira", 1]])
                if (t % 25 === 0) sound(dim, "bubble.pop", center, 2, 0.5)
                if (t % 40 === 20) sound(dim, "mob.slime.squish", center, 1.2, 0.5)
                if (t % 5 === 0) for (const target of targetsIn(player, dim, center, radius)) {
                    if (target.location.y > center.y + 1.5) continue // voando ou pulando por cima
                    paralyze(target, 10)
                    const inward = normalize({ ...addVec(center, target.location, -1), y: 0 })
                    force(player, target, inward, 0.25, -0.2)
                    if (t % 20 === 0) {
                        hurt(player, target, SWAMP.damage)
                        effect(dim, "fox:te_respingo", up(target.location, 0.2), 1.4)
                    }
                }
                yield 1
            }
        } finally {
            dust(dim, up(center, 0.1), radius, [["poeira", 0.8]])
            crumble([swamp], 12)
        }
    },
})
