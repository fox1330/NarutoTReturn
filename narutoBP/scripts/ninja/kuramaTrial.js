import * as mc from "@minecraft/server"
import { addVec, cooldownOf, distanceBetween, normalize, shakeCamera, sound, startUseCooldown, up } from "../jutsus/elements/base.js"
import { drawIn, snap, tugOfWar } from "../boss/chainSealing.js"
import { fightInside, takeKurama } from "../boss/kurama.js"
import { enterKuramaMode, isTransformed, revertForm } from "./forms.js"
import { lockMovement } from "./inputLock.js"
import { KURAMA } from "./jinchuuriki.js"
import { fx, hasKuramaMode, winKuramaMode } from "./kuramaMode.js"
import { tune } from "./loadBalance.js"
import { applyHealth, healthProportion } from "./playerData.js"
import { SPAWN, gateDimension, hideBeast, insideGate, leaveGate, setScenery, spotInGate } from "./sealGate.js"
import { setHandsBusy } from "./seals.js"
import { msg, t as text } from "./text.js"

// Como se ganha o modo Kurama: no portão do selo, agachar e tocar nas grades leva o jogador para dentro da jaula, e ela luta.
// Enfraquecida, as correntes a seguram e vem o cabo de guerra pelo chakra dela (o mesmo do Kongou Fuusa, em boss/chainSealing.js).
// Ganhou: o modo é dele para sempre. Perdeu: volta ao mundo como estava, e pode tentar de novo depois. Ninguém morre lá dentro.
const RULES = { below: 50, retry: 60, flood: 90 }
const TUG = { start: 35, perClick: 4, drain: 16, heave: 2.2, uzumaki: 30 }
tune(["modes", "Kurama Mode", "gate_fight"], {
    kurama_weakens_below_health_percent: [RULES, "below", { min: 5, max: 99 }], seconds_to_try_again: [RULES, "retry", { max: 86400 }],
    bar_start_percent: [TUG, "start", { min: 5, max: 95 }], bar_percent_per_click: [TUG, "perClick", { min: 0.5, max: 100 }],
    bar_drain_percent_per_second: [TUG, "drain", { max: 200 }], drain_multiplier_when_she_pulls: [TUG, "heave", { min: 1, max: 10 }],
    uzumaki_drain_reduction_percent: [TUG, "uzumaki", { max: 100 }], seconds_to_absorb_her_chakra: [RULES, "flood", { min: 1, max: 30, x: 20 }],
})

const TAG = "fox_luta_kurama" // com ela, o golpe que o mataria só acaba com a luta (damage_sensor do entities/jogador/player.json)
const COOLDOWN = "luta_kurama", BOSS = "fox:kurama"
const START = spotInGate(0, 0, 9), THRONE = spotInGate(0, 0, 46)
const ROOM = { x: 25, near: 20, far: 62 } // até onde ela anda, para o corpo não entrar nas paredes
const GOLD = { red: 1, green: 0.78, blue: 0.3 }, NIGHT = { red: 0, green: 0, blue: 0 }
// luzes que só existem durante a luta
const LIGHTS = [-27, -9, 9, 27].flatMap(x => [13, 29, 45, 61, 75].flatMap(z => [3, 15].map(y => spotInGate(x, y, z))))

const trials = new Map() // id do jogador -> { player, boss, stage, weak, beaten, part, steps }
export const inTrial = player => trials.has(player.id)
/** true no cabo de guerra e no fim: não dá para sair pelo pergaminho no meio */
export const isStruggling = player => ["tug", "won", "leaving"].includes(trials.get(player.id)?.stage)

const canTry = player => insideGate(player) && KURAMA.isHolder(player) && !hasKuramaMode(player) && !inTrial(player)
/** O que aparece perto do portão, ou undefined */
export function trialHint(player) {
    if (!canTry(player)) return
    const missing = cooldownOf(player, COOLDOWN)
    return missing > 0 ? msg("§7", text("trial.wait", Math.ceil(missing / 20))) : msg("§6", text("trial.hint"))
}

const alive = player => player.isValid() && player.getComponent("minecraft:health").currentValue > 0
const tell = (player, ...parts) => player.onScreenDisplay.setActionBar(msg("§l", ...parts))
const fade = (player, hold, fadeColor = NIGHT) => { try { player.camera.fade({ fadeColor, fadeTime: { fadeInTime: 0.5, holdTime: hold, fadeOutTime: 0.7 } }) } catch { } }
function setLights(on) {
    const dim = gateDimension()
    for (const pos of LIGHTS) try {
        const block = dim.getBlock(pos)
        if (on ? block?.isAir : block?.typeId === "minecraft:light_block_11") dim.setBlockType(pos, on ? "minecraft:light_block_11" : "minecraft:air")
    } catch { }
}
const removeBosses = () => { for (const boss of gateDimension().getEntities({ type: BOSS })) takeKurama(boss) }

//-----------------A LUTA------------------------//
/** Chamado ao tocar no portão agachado. false: ele não tem o que ganhar dela */
export function startTrial(player) {
    if (!canTry(player)) return false
    if (cooldownOf(player, COOLDOWN) > 0) return true
    if (trials.size) { // só há uma jaula
        tell(player, "§c", text("trial.busy"))
        return true
    }
    const trial = { player, stage: "start", part: healthProportion(player), weak: false, beaten: false }
    trials.set(player.id, trial)
    trial.steps = run(trial)
    return true
}

// Acaba sozinha se ele morrer, sair de lá ou perder a Kurama: quem confere é o intervalo do fim do arquivo
function* run(trial) {
    const { player } = trial, dim = gateDimension()
    sound(dim, "mob.warden.heartbeat", player.location, 3, 0.6)
    fade(player, 0.6)
    for (let t = 0; t < 12; t++) { // as grades o deixam passar
        lockMovement(player, 3)
        yield
    }
    hideBeast()
    removeBosses()
    setLights(true)
    const boss = trial.boss = dim.spawnEntity(BOSS, THRONE)
    boss.teleport(THRONE, { rotation: { x: 0, y: 180 } })
    fightInside(boss, RULES.below, () => { trial.weak = true })
    player.addTag(TAG)
    player.teleport(START, { rotation: { x: -14, y: 0 } })
    trial.stage = "fight"
    for (let t = 0; t < 50; t++) {
        if (t === 16) {
            sound(dim, "mob.enderdragon.growl", THRONE, 6, 0.5)
            sound(dim, "mob.ravager.roar", THRONE, 5, 0.45)
            shakeCamera(player, 1.6, 1.2)
        }
        if (t > 10) tell(player, "§6", text("trial.begin"))
        yield
    }
    while (!trial.weak) {
        if (trial.beaten) return yield* lose(trial)
        if (!boss.isValid()) return yield* lose(trial) // alguém a tirou por comando
        keepInside(player, boss)
        yield
    }
    trial.stage = "tug" // daqui em diante, nada mais o fere
    for (let t = 0; t < 46; t++) { // ela cai
        tell(player, "§6", text("trial.weak"))
        yield
    }
    setHandsBusy(player.id, true) // os cliques puxam o chakra, não dão socos
    const view = normalize(addVec(up(boss.location, 8), player.getHeadLocation(), -1))
    player.setRotation({ x: -Math.asin(view.y) * 180 / Math.PI, y: Math.atan2(-view.x, view.z) * 180 / Math.PI })
    const won = yield* tugOfWar(player, boss, {
        rules: TUG, title: text("trial.pull"), low: "trial.losing", any: true,
        onPull(part, t) { // o chakra dela vem em ondas; quanto mais cheia a barra, mais ouro
            if (t % 2) return
            const spread = () => (Math.random() - 0.5) * 9, from = addVec(boss.location, { x: spread(), y: 5 + Math.random() * 9, z: spread() })
            stream(dim, from, up(player.location, 1), part)
        },
    })
    if (!won) {
        if (boss.isValid()) snap(player, boss, "trial.broke_free")
        for (let t = 0; t < 34; t++) {
            lockMovement(player, 3)
            yield
        }
        return yield* lose(trial)
    }
    trial.stage = "won"
    const taken = yield* drawIn(player, boss, {
        ticks: RULES.flood, title: text("trial.absorbing"),
        onFlow: (from, belly, part) => stream(dim, from, belly, 0.4 + part),
    })
    if (!taken) return yield* lose(trial)
    yield* win(trial)
}

// fio dourado de chakra, dela até ele
function stream(dim, from, to, part) {
    const line = addVec(to, from, -1), dir = normalize(line), comp = distanceBetween(from, to)
    fx(dim, "rastro", from, { num: 6 + part * 26, comp, dx: dir.x, dy: dir.y, dz: dir.z, raio: 0.5 + part * 0.4, tam: 0.16 + part * 0.16, vida: 0.5 })
}

function keepInside(player, boss) {
    const { x, y, z } = boss.location, spot = { x: Math.max(-ROOM.x, Math.min(ROOM.x, x)), y, z: Math.max(ROOM.near, Math.min(ROOM.far, z)) }
    if (Math.hypot(spot.x - x, spot.z - z) > 0.3 || y < SPAWN.y - 3) boss.teleport({ ...spot, y: Math.max(y, SPAWN.y) }, { keepVelocity: false })
    const feet = player.location
    if (feet.z < 2 || feet.y < SPAWN.y - 3) player.teleport(START, { rotation: { x: 0, y: 0 } }) // um jutsu o tirou da jaula
}

//-----------------FIM------------------------//
function finish(trial) {
    const { player } = trial, id = player.isValid() ? player.id : undefined
    for (const [key, other] of trials) if (other === trial) {
        trials.delete(key)
        setHandsBusy(key, false)
    }
    try { trial.steps.return() } catch { } // limpa a barra e o alvo dos cliques
    if (id === undefined) return clean()
    player.removeTag(TAG)
    if (!hasKuramaMode(player)) startUseCooldown(player, COOLDOWN, RULES.retry)
    clean()
}
function clean() {
    try {
        removeBosses()
        setLights(false)
        const [inside] = gateDimension().getPlayers()
        if (inside) setScenery(inside) // quem continua lá a vê presa de novo
    } catch { } // o lugar já foi descarregado: ao entrar de novo, ele é arrumado
}

/** Volta ao mundo com a mesma parte da vida que tinha antes: a luta foi dentro dele */
function goBack(trial, color, hold) {
    const { player, part } = trial
    trial.stage = "leaving"
    leaveGate(player, { color, hold, arrive: () => {
        finish(trial)
        applyHealth(player, false, Math.max(0.1, part))
    } })
}
function* lose(trial) {
    const { player } = trial
    sound(gateDimension(), "mob.wither.death", player.location, 1, 0.6)
    goBack(trial, { red: 0.35, green: 0, blue: 0 }, 1)
    for (let t = 0; t < 60; t++) { // até ele chegar ao mundo
        lockMovement(player, 3)
        tell(player, "§c", text("trial.lost"))
        yield
    }
}

function* win(trial) {
    const { player } = trial, dim = gateDimension(), spot = player.location
    takeKurama(trial.boss)
    winKuramaMode(player)
    setHandsBusy(player.id, false)
    if (isTransformed(player)) revertForm(player)
    player.setProperty("fox:pre_modes", "kurama_mode")
    fx(dim, "onda", up(spot, 0.2), { raio: 9, vida: 0.8 })
    sound(dim, "random.totem", spot, 1.5, 0.9)
    for (let t = 0; t < 6; t++) { // a forma anterior sai antes de a nova entrar
        lockMovement(player, 3)
        yield
    }
    enterKuramaMode(player)
    for (let t = 0; t < 90; t++) {
        lockMovement(player, 3)
        if (t > 20) tell(player, "§e", text("trial.won"))
        yield
    }
    goBack(trial, GOLD, 0.6)
    for (let t = 0; t < 60; t++) yield
}

mc.system.runInterval(() => {
    for (const trial of [...trials.values()]) {
        const { player, stage } = trial
        try {
            // ele morreu, saiu do mundo, saiu do portão ou a Kurama foi tirada dele
            if (!alive(player) || stage !== "leaving" && (!insideGate(player) || !KURAMA.isHolder(player))) finish(trial)
            else if (trial.steps.next().done && trials.has(player.id)) finish(trial)
        } catch (error) {
            console.warn(`[kuramaTrial] ${error}`)
            finish(trial)
            if (player.isValid() && insideGate(player)) leaveGate(player)
        }
    }
})
// quem está na jaula sem luta (o mundo foi fechado no meio) volta para o salão
mc.system.runInterval(() => {
    for (const player of mc.world.getAllPlayers()) {
        if (!insideGate(player) || inTrial(player) || player.location.z < 2) continue
        player.teleport(SPAWN, { rotation: { x: 0, y: 0 } })
        if (!trials.size) clean()
    }
}, 20)

mc.system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    const trial = id === "fox:derrota_kurama" && sourceEntity && trials.get(sourceEntity.id)
    if (trial) trial.beaten = true
})
mc.world.afterEvents.playerSpawn.subscribe(({ player }) => { if (!inTrial(player)) player.removeTag(TAG) })
mc.world.afterEvents.playerLeave.subscribe(({ playerId }) => { const trial = trials.get(playerId); if (trial) finish(trial) })
