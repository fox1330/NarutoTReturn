import * as mc from "@minecraft/server"
import * as balanceFile from "../balance.js"
import { JUTSUS, FORM_JUTSUS } from "./config.js"
import { msg, t } from "./text.js"

// Coloca os valores de scripts/balance.js no lugar dos que estão no código.
// O arquivo entra por um "import" comum porque o jogo não lê .json nem carrega arquivos depois que os scripts começaram.
// Cada arquivo diz o que pode ser ajustado com tune() ou, nos jutsus, com "settings" em register().
// O que faltar ou estiver errado nele fica com o valor do código, e um aviso aparece no chat e no registro.

const tree = {} // o mesmo desenho do arquivo; cada ponta é um ajuste { obj, key, defaultValue, ... }
const afterLoad = []

/**
 * path: onde fica no arquivo. fields: { nome no arquivo: [objeto, chave, opções] }, com as opções
 * min, max, integer e x (o valor guardado é o do arquivo vezes x: 20 passa segundos para ticks, arredondados a não ser com decimal).
 */
export function tune(path, fields) {
    let spot = tree
    for (const part of path) spot = spot[part] ??= {}
    for (const [name, [obj, key, { min = 0, max = 100000, integer = false, x = 1, decimal = x === 1 } = {}]] of Object.entries(fields)) {
        spot[name] = { setting: true, obj, key, min, max, integer, x, decimal, defaultValue: obj[key] }
    }
}

// Chamado quando os valores do arquivo já estão valendo
export const onChange = callback => afterLoad.push(callback)

const GROUPS = { fogo: "fire", vento: "wind", terra: "earth", agua: "water", raio: "lightning", madeira: "wood", areia: "sand", rinnegan: "rinnegan" }
export function tuneJutsu(id, fields, name, group) {
    const jutsu = [...JUTSUS, ...FORM_JUTSUS].find(jutsu => jutsu.id === id)
    tune(["jutsus", group ?? GROUPS[jutsu.element] ?? (jutsu.eyes ? "mangekyou" : jutsu.tomoes ? "sharingan" : "Kc_cloak 4"), name ?? jutsu.name], fields)
}

//-----------------LEITURA------------------------//
const warnings = []
function notify(key, ...args) {
    warnings.push(t(`balance.${key}`, ...args))
    console.warn(`[balance] ${key}: ${args.join(" | ")}`)
}
let readCount = 0, changedCount = 0, state = t("balance.not_read")

function assignValue(setting, value, where) {
    const { obj, key, min, max, integer, x, decimal, defaultValue } = setting
    if (typeof value !== "number" || !Number.isFinite(value)) return notify("not_a_number", where, defaultValue / x)
    let correct = Math.min(max, Math.max(min, value))
    if (integer) correct = Math.round(correct)
    if (correct !== value) value < min || value > max ? notify("out_of_range", where, value, min, max, correct) : notify("not_an_integer", where, value, correct)
    readCount++
    const fresh = decimal ? correct * x : Math.round(correct * x)
    if (Math.abs(fresh - defaultValue) < 1e-9) return obj[key] = defaultValue
    changedCount++
    obj[key] = fresh
}

function walkTree(spot, values, where) {
    for (const [name, value] of Object.entries(values)) {
        const here = [...where, name], setting = spot[name]
        if (!setting || !Object.hasOwn(spot, name)) notify("unknown_name", here.join(" > "))
        else if (setting.setting) assignValue(setting, value, here.join(" > "))
        else if (value && typeof value === "object" && !Array.isArray(value)) walkTree(setting, value, here)
        else notify("needs_braces", here.join(" > "))
    }
}

export function apply(values) {
    warnings.length = readCount = changedCount = 0
    if (!values || typeof values !== "object") notify("empty_file")
    else walkTree(tree, values, [])
    state = t("balance.read", readCount, changedCount)
    // só quando o mundo já pode ser usado
    mc.system.run(() => {
        for (const callback of afterLoad) {
            try { callback() } catch (error) { console.error(`[balance] ${error}`) }
        }
        for (const player of mc.world.getAllPlayers()) report(player) // depois de um /reload
    })
    console.warn(`[balance] ${readCount} values read, ${changedCount} different from the original`)
}

const report = player => {
    for (const warning of warnings.slice(0, 5)) player.sendMessage(msg("§e[balance] §f", warning))
    if (warnings.length > 5) player.sendMessage(msg("§e[balance] §f", t("balance.more", warnings.length - 5)))
}

export const loadBalance = () => apply(balanceFile.default)

mc.world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => { if (initialSpawn) report(player) })
// /scriptevent fox:balance conta o que foi lido
mc.system.afterEvents.scriptEventReceive.subscribe(({ id, sourceEntity }) => {
    if (id !== "fox:balance" || !(sourceEntity instanceof mc.Player)) return
    sourceEntity.sendMessage(msg("§a[balance] §f", state))
    report(sourceEntity)
})

// Para gerar o arquivo com os valores do código
export const toJson = (spot = tree) => Object.fromEntries(Object.entries(spot).map(([name, value]) =>
    [name, value.setting ? +(value.defaultValue / value.x).toFixed(4) : toJson(value)]))
