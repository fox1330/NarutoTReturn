import * as mc from "@minecraft/server"
import { circleCrows, feathers, flyOver, gatherCrows, scatterCrows, stopCircle } from "./crows.js"
import { copyLook, DREAM, leaveBody, removeBody } from "./gateBody.js"
import { createPlace, readReturn, saveReturn } from "./places.js"
import { msg, t } from "./text.js"

// O mundo da ilusão (dimensions/genjutsu.json), para onde vai quem é pego pelo Genjutsu: Sharingan (jutsus/genjutsu.js).
// Céu vermelho, lua negra e cruzes em volta de um chão escuro. O corpo fica no mundo, como no portão do selo (gateBody.js),
// e cópias de quem lançou o genjutsu atacam até o tempo acabar ou até todas caírem. Cabe uma pessoa por vez.
// damage e health são grupos do entities/genjutsu/clone_genjutsu.json: damage de 1 a 20, health de 10 em 10 até 200
export const ILLUSION = { seconds: 15, clones: 8, damage: 3, health: 30 }

const FLOOR = 65, RING = 23, ROOF = 14, EDGE = 46
const at = (x, y, z) => ({ x, y: FLOOR + y, z })
const CENTER = at(0.5, 0, 0.5)
const CLONE = "fox:clone_genjutsu", SKYBOX = "fox:ceu_genjutsu"
const now = () => mc.system.currentTick

//-----------------CONSTRUÇÃO------------------------//
const random = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v) } // sempre o mesmo lugar
const halfAt = (z, radius) => Math.floor(Math.sqrt(Math.max(0, radius * radius - z * z)))

function cross(fill, x, z, tall) {
    fill(at(x, 0, z), at(x, tall, z), "polished_blackstone")
    // a travessa fica de frente para o meio
    const wide = Math.abs(x) > Math.abs(z) ? { x: 0, z: 2 } : { x: 2, z: 0 }
    fill(at(x - wide.x, tall - 2, z - wide.z), at(x + wide.x, tall - 2, z + wide.z), "polished_blackstone")
    fill(at(x - 1, 0, z - 1), at(x + 1, 0, z + 1), "blackstone")
    fill(at(x, 0, z), at(x, 0, z), "polished_blackstone")
}

function* build(fill) {
    for (let y = 0; y <= ROOF; y += 5) {
        fill(at(-EDGE, y, -EDGE), at(EDGE, Math.min(y + 2, ROOF), EDGE), "air")
        fill(at(-EDGE, y + 3, -EDGE), at(EDGE, Math.min(y + 4, ROOF + 1), EDGE), "air")
        yield
    }
    for (let z = -EDGE; z <= EDGE; z++) {
        const half = halfAt(z, EDGE)
        fill(at(-half, -2, z), at(half, -2, z), "bedrock")
        fill(at(-half, -1, z), at(half, -1, z), "black_concrete")
        if (z % 6 === 0) yield
    }
    // manchas de pedra, para o chão não ser liso
    for (let i = 0; i < 90; i++) {
        const angle = random(i, 1) * Math.PI * 2, far = Math.sqrt(random(i, 2)) * (EDGE - 6), size = 1 + Math.floor(random(i, 3) * 3)
        const x = Math.round(Math.cos(angle) * far), z = Math.round(Math.sin(angle) * far)
        fill(at(x, -1, z), at(x + size, -1, z + Math.floor(size * 0.6)), ["blackstone", "basalt", "polished_blackstone", "blackstone"][i % 4])
        if (i % 15 === 0) yield
    }
    // a parede que não se vê, e a tampa dela
    for (let z = -RING; z <= RING; z++) {
        const half = halfAt(z, RING), inner = Math.min(half, halfAt(Math.abs(z) + 1, RING))
        for (const side of [-1, 1]) fill(at(Math.min(side * inner, side * half), 0, z), at(Math.max(side * inner, side * half), ROOF, z), "barrier")
        fill(at(-half, ROOF, z), at(half, ROOF, z), "barrier")
        if (z % 6 === 0) yield
    }
    for (let i = 0; i < 14; i++) {
        const angle = (i + 0.3 * random(i, 5)) / 14 * Math.PI * 2, far = RING + 4 + random(i, 6) * 11
        cross(fill, Math.round(Math.cos(angle) * far), Math.round(Math.sin(angle) * far), 6 + Math.floor(random(i, 7) * 5))
    }
    yield
    for (let x = -36; x <= 36; x += 9) for (let z = -36; z <= 36; z += 9) if (Math.hypot(x, z) < EDGE - 4) fill(at(x, 4, z), at(x, 4, z), "light_block_15")
}

const place = createPlace({ id: "genjutsu", min: at(-EDGE, -2, -EDGE), max: at(EDGE, ROOF + 1, EDGE), version: 1, build, fog: "nevoa_genjutsu" })
export const openDream = place.open, dreamReady = place.ready, insideDream = place.contains

function setScenery() {
    const dim = place.dimension(), [sky, ...extra] = dim.getEntities({ type: SKYBOX })
    for (const other of extra) other.remove()
    const spot = at(0.5, 4, 0.5), dome = sky ?? dim.spawnEntity(SKYBOX, spot)
    dome.teleport(spot, { rotation: { x: 0, y: 0 } }) // a lua fica para o lado em que ele chega olhando
    for (const clone of dim.getEntities({ type: CLONE })) clone.remove()
}

//-----------------A ILUSÃO------------------------//
let trip // { caster, victim, id, clones: Map, sentAt, until, ready, fighting, circling: os corvos em volta do corpo }
export const dreamBusy = () => !!trip

const RED = { red: 0.55, green: 0, blue: 0 }
const fade = (player, hold) => { try { player.camera.fade({ fadeColor: RED, fadeTime: { fadeInTime: 0.3, holdTime: hold, fadeOutTime: 0.8 } }) } catch { } }
const isAlive = entity => entity.isValid() && entity.getComponent("minecraft:health")?.currentValue > 0
function sound(name, location, volume, pitch) {
    try { place.dimension().playSound(name, location, { volume, pitch }) } catch { }
}

/** Manda o jogador para a ilusão de quem lançou. false se já há alguém nela ou se o lugar não carregou */
export function trap(caster, victim) {
    if (trip || !dreamReady()) return false
    const own = trip = { caster, victim, id: victim.id, clones: new Map(), sentAt: now(), until: Infinity, ready: Infinity, fighting: false, circling: undefined }
    saveReturn(victim, DREAM)
    fade(victim, 0.9)
    victim.playSound("mob.wither.spawn", { volume: 0.35, pitch: 1.6 })
    mc.system.runTimeout(() => {
        if (trip !== own) return
        if (!isAlive(victim)) return end(false)
        try {
            leaveBody(victim)
            const { location, dimension } = readReturn(victim, DREAM)
            own.circling = circleCrows(dimension, location)
            setScenery()
            victim.teleport(CENTER, { dimension: place.dimension(), rotation: { x: 0, y: 0 } })
        } catch (error) {
            console.warn(`[genjutsu] ${error}`)
            end(false)
            victim.setDynamicProperty(DREAM, undefined)
            removeBody(victim)
        }
    }, 8)
    // as cópias esperam ele chegar (watchTrip): a troca de dimensão demora um pouco
    return true
}

function addClone(own, index) {
    const { caster, victim } = own
    if (trip !== own || !caster.isValid() || !isAlive(victim) || !insideDream(victim)) return
    const angle = (index + Math.random() * 0.5) / ILLUSION.clones * Math.PI * 2, far = 7 + Math.random() * 4
    const spot = { x: victim.location.x + Math.cos(angle) * far, y: FLOOR, z: victim.location.z + Math.sin(angle) * far }
    const reach = Math.hypot(spot.x, spot.z), most = RING - 3
    if (reach > most) { spot.x *= most / reach; spot.z *= most / reach }
    const yaw = Math.atan2(-(victim.location.x - spot.x), victim.location.z - spot.z) * 180 / Math.PI
    gatherCrows(place.dimension(), spot)
    sound("mob.bat.takeoff", spot, 1, 0.6)
    mc.system.runTimeout(() => {
        if (trip !== own || !caster.isValid()) return
        const clone = place.dimension().spawnEntity(CLONE, spot)
        own.clones.set(clone.id, clone)
        clone.teleport(spot, { rotation: { x: 0, y: yaw } })
        clone.triggerEvent(`fox:dano_${ILLUSION.damage}`)
        clone.triggerEvent(`fox:vida_${Math.max(1, Math.round(ILLUSION.health / 10))}`)
        copyLook(caster, { body: clone, worn: {}, mode: undefined })
        clone.nameTag = caster.name
        feathers(place.dimension(), spot)
    }, 11)
}

function startFight(own) {
    own.fighting = true
    own.until = now() + ILLUSION.seconds * 20 + ILLUSION.clones * 3
    own.ready = now() + ILLUSION.clones * 3 + 14
    sound("mob.parrot.idle", own.victim.location, 2, 0.4)
    for (let i = 0; i < ILLUSION.clones; i++) mc.system.runTimeout(() => { try { addClone(own, i) } catch (error) { console.warn(`[genjutsu] ${error}`) } }, 2 + i * 3)
}

function dissolve(clone) {
    if (!clone.isValid()) return
    const { location, dimension } = clone
    scatterCrows(dimension, location)
    sound("mob.bat.takeoff", location, 1.2, 0.7)
    clone.remove()
}

/** Acaba a ilusão. broken: ele venceu todas as cópias */
function end(broken) {
    const own = trip
    if (!own) return
    trip = undefined
    for (const clone of own.clones.values()) dissolve(clone)
    if (own.circling) stopCircle(own.circling)
    const { victim, caster } = own
    if (caster?.isValid() && own.fighting) caster.onScreenDisplay.setActionBar(msg(broken ? "§7" : "§c", t(broken ? "genjutsu.broken_by" : "genjutsu.over", victim.isValid() ? victim.name : "?")))
    if (!victim.isValid()) return
    if (own.fighting && isAlive(victim)) victim.onScreenDisplay.setActionBar(msg(broken ? "§a" : "§7", t(broken ? "genjutsu.broken" : "genjutsu.woke")))
    if (insideDream(victim) && isAlive(victim)) wake(victim)
}

const waking = new Set() // ids de quem já está voltando
function wake(player) {
    if (waking.has(player.id)) return
    waking.add(player.id)
    fade(player, 0.3)
    mc.system.runTimeout(() => {
        waking.delete(player.id)
        if (!player.isValid() || !insideDream(player) || !isAlive(player)) return
        // sem o ponto guardado (não deveria acontecer), volta para onde renasce
        const spawn = player.getSpawnPoint() ?? { ...mc.world.getDefaultSpawnLocation(), dimension: mc.world.getDimension("overworld") }
        const { location, dimension, rotation } = readReturn(player, DREAM) ?? { location: { x: spawn.x + 0.5, y: Math.min(spawn.y, 320), z: spawn.z + 0.5 }, dimension: spawn.dimension, rotation: { x: 0, y: 0 } }
        removeBody(player)
        player.teleport(location, { dimension, rotation })
        player.setDynamicProperty(DREAM, undefined)
        mc.system.runTimeout(() => feathers(dimension, location), 5)
    }, 9)
}

//-----------------ENQUANTO DURA------------------------//
function watchTrip() {
    const own = trip, { victim } = own
    place.open()
    if (!victim.isValid() || !isAlive(victim)) return end(false)
    if (!insideDream(victim)) {
        // ainda está chegando; depois disso, saiu de outro jeito (o Kamui, um comando)
        if (now() - own.sentAt > (own.fighting ? 0 : 200)) end(false)
        return
    }
    if (now() % 15 === 0) flyOver(place.dimension(), at(0.5, 7, 0.5)) // corvos no céu, enquanto ele estiver aqui
    if (!own.fighting) return startFight(own)
    if (victim.location.y < FLOOR - 6) victim.teleport(CENTER)
    for (const [id, clone] of own.clones) if (!isAlive(clone)) own.clones.delete(id)
    if (now() >= own.until) return end(false)
    if (now() >= own.ready && !own.clones.size) return end(true)
    victim.onScreenDisplay.setActionBar(msg("§c", t("genjutsu.trapped", Math.ceil(Math.min(ILLUSION.seconds * 20, own.until - now()) / 20), own.clones.size)))
}

const outside = new Map() // id do jogador -> tick em que foi visto fora com a volta ainda guardada
function watchPlayer(player) {
    if (trip?.id === player.id) return outside.delete(player.id)
    if (insideDream(player)) { // a ilusão acabou sem ele, ou ele entrou no mundo já aqui dentro
        outside.delete(player.id)
        if (isAlive(player)) wake(player)
    } else if (player.getDynamicProperty(DREAM) !== undefined && player.dimension.id !== "fox:kamui") {
        if (!outside.has(player.id)) outside.set(player.id, now())
        else if (now() - outside.get(player.id) > 100) {
            outside.delete(player.id)
            player.setDynamicProperty(DREAM, undefined)
        }
    }
}
mc.system.runInterval(() => {
    try { if (trip) watchTrip() } catch (error) {
        console.warn(`[genjutsu] ${error}`)
        end(false)
    }
    for (const player of mc.world.getAllPlayers()) try { watchPlayer(player) } catch (error) { console.warn(`[genjutsu] ${error}`) }
}, 5)

// A cópia que cai se desfaz em corvos, sem a animação de morte
mc.world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    if (!deadEntity.isValid() || deadEntity.typeId !== CLONE) return
    trip?.clones.delete(deadEntity.id)
    dissolve(deadEntity)
}, { entityTypes: [CLONE] })

// Quem morre lá dentro renasce no lugar de sempre, e o que caiu volta para onde o corpo dele estava
mc.world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    if (!deadEntity.isValid() || !insideDream(deadEntity)) return
    const back = readReturn(/** @type {mc.Player} */ (deadEntity), DREAM), { location, dimension } = deadEntity
    if (!back) return
    mc.system.runTimeout(() => {
        for (const type of ["minecraft:item", "minecraft:xp_orb"]) for (const item of dimension.getEntities({ type, location, maxDistance: 8 })) {
            try { item.teleport(back.location, { dimension: back.dimension }) } catch { } // lugar não carregado: fica lá
        }
    }, 3)
}, { entityTypes: ["minecraft:player"] })

mc.world.beforeEvents.playerBreakBlock.subscribe(event => { if (insideDream(event.player)) event.cancel = true })
mc.world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => { if (!initialSpawn && !insideDream(player)) player.setDynamicProperty(DREAM, undefined) })
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    outside.delete(playerId)
    waking.delete(playerId)
    if (trip?.id === playerId) end(false)
})
