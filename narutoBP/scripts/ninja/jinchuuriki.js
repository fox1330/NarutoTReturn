import * as mc from "@minecraft/server"
import { tune } from "./loadBalance.js"
import { msg, t } from "./text.js"

// Quem tem uma bijuu selada no corpo.
//   Shukaku: abre a aba de areia (jutsus/elements/sand.js) e o modo Shukaku. O selamento está em boss/sealing.js.
//   Kurama: abre os mantos Kc_cloak e o portão do selo (sealGate.js), e o selo fica à vista na barriga. O selamento está em boss/chainSealing.js.
// As listas são do mundo, e não de cada jogador, porque só cabe um número certo de jinchuurikis nele. Morrer não tira.
const RULES = { shukaku: 1, kurama: 1, shukakuMode: 1, kcCloak: 1, both: 0 }
tune(["jinchuuriki"], {
    max_per_world: [RULES, "shukaku", { min: 1, max: 100, integer: true }],
    shukaku_mode_only_for_jinchuuriki: [RULES, "shukakuMode", { max: 1, integer: true }],
    kurama_max_per_world: [RULES, "kurama", { min: 1, max: 100, integer: true }],
    kc_cloak_only_for_jinchuuriki: [RULES, "kcCloak", { max: 1, integer: true }],
    can_have_both_beasts: [RULES, "both", { max: 1, integer: true }],
})

/**
 * id: o nome da bijuu, usado na lista do mundo e na marca dos comandos (@a[tag=jinchuuriki_<id>]).
 * property: propriedade do jogador que mostra o selo na barriga. texts: prefixo das frases. event: final do nome dos comandos.
 */
function beastSeal(id, { property, texts, event }) {
    const KEY = `fox:jinchuuriki_${id}`, TAG = `jinchuuriki_${id}`, free = []
    let saved // [{ id, name }], lida do mundo uma vez só
    const holders = () => {
        if (saved) return saved
        try { saved = JSON.parse(String(mc.world.getDynamicProperty(KEY) ?? "[]")) } catch { saved = [] }
        if (!Array.isArray(saved)) saved = []
        return saved
    }
    const save = list => {
        saved = list
        mc.world.setDynamicProperty(KEY, list.length ? JSON.stringify(list) : undefined)
    }
    const mark = (player, active) => {
        if (active) player.addTag(TAG)
        else player.removeTag(TAG)
        if (property) player.setProperty(property, active)
        if (!active) for (const callback of free) callback(player)
    }
    const seal = {
        isHolder: player => holders().some(holder => holder.id === player.id),
        hasRoom: () => holders().length < RULES[id],
        /** Nomes de quem já tem, para avisar */
        names: () => holders().map(({ name }) => name).join(", "),
        /** O que fazer quando alguém perde a bijuu */
        onFreed: callback => free.push(callback),
        set(player, active) {
            const others = holders().filter(holder => holder.id !== player.id)
            save(active ? [...others, { id: player.id, name: player.name }] : others)
            mark(player, active)
        },
    }

    // Para testar: /function jinchuuriki e /function tirar_jinchuuriki (com _kurama no fim, os da Kurama).
    // Com o mundo cheio, o comando tira do mais antigo
    mc.system.afterEvents.scriptEventReceive.subscribe(({ id: command, sourceEntity }) => {
        if (!(sourceEntity instanceof mc.Player)) return
        if (command === `fox:jinchuuriki${event}`) {
            while (!seal.isHolder(sourceEntity) && !seal.hasRoom()) {
                const [oldest] = holders(), online = mc.world.getAllPlayers().find(player => player.id === oldest.id)
                if (online) seal.set(online, false)
                else save(holders().slice(1))
            }
            seal.set(sourceEntity, true)
            sourceEntity.sendMessage(msg("§e", t(`${texts}.now`)))
        } else if (command === `fox:tirar_jinchuuriki${event}`) {
            const had = seal.isHolder(sourceEntity)
            if (had) seal.set(sourceEntity, false)
            sourceEntity.sendMessage(msg("§e", t(had ? `${texts}.removed` : `${texts}.none`)))
        }
    })

    // Quem ganhou ou perdeu enquanto estava fora do mundo
    mc.world.afterEvents.playerSpawn.subscribe(({ player, initialSpawn }) => {
        const holder = seal.isHolder(player)
        if (property && player.getProperty(property) !== holder) player.setProperty(property, holder)
        if (initialSpawn && holder !== player.hasTag(TAG)) mark(player, holder)
    })
    return seal
}

export const SHUKAKU = beastSeal("shukaku", { texts: "jinchuuriki", event: "" })
export const KURAMA = beastSeal("kurama", { property: "fox:selo_kurama", texts: "jinchuuriki_kurama", event: "_kurama" })

// O do Shukaku, com os nomes que os outros arquivos usam
export const { isHolder: isJinchuuriki, hasRoom, names: holderNames, onFreed, set: setJinchuuriki } = SHUKAKU
/** false se ele já tem uma bijuu e o mundo não deixa ter duas (can_have_both_beasts) */
export const canHoldAnother = player => RULES.both > 0 || !SHUKAKU.isHolder(player) && !KURAMA.isHolder(player)
export const canUseShukakuMode = player => RULES.shukakuMode < 1 || SHUKAKU.isHolder(player)
export const canUseKcCloak = player => RULES.kcCloak < 1 || KURAMA.isHolder(player)
