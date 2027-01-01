import * as mc from "@minecraft/server"
import { dealDamage } from "./ninja/combat.js"
import { COMBAT } from "./ninja/config.js"
import { toggleForm } from "./ninja/forms.js"
import { weaponDamage } from "./ninja/gunbai.js"
import { isHidden } from "./ninja/intangible.js"








const debug = false
mc.system.runInterval(() => {
    const players = mc.world.getAllPlayers()
    if (!debug) return;
    for (const player of players) {
        const propertyValue = player.getProperty('fox:modes')
        player.sendMessage(propertyValue)


    }

},20)



//-----------------TRANSFORMAR------------------------//


// a forma é escolhida no pergaminho (ninja/forms.js); este item faz o mesmo que usá-lo agachado
mc.world.afterEvents.itemUse.subscribe(({ source, itemStack }) => {
    if (itemStack.typeId == "fox:transform_item") mc.system.run(() => toggleForm(source))
})



//-----------------ATUALIZAR DANO------------------------//



mc.world.afterEvents.entityHitEntity.subscribe(event => {
    const player = event.damagingEntity;
    const target = event.hitEntity;
    if (isHidden(player)) return; // sumido no Kamui não fere ninguém
    // o chidori e o rasengan têm o golpe deles; somar este aqui mataria o alvo antes da animação, ou passaria do dano do rasengan
    const ownStrike = { garra: "fox:raiton_garra", rasengan: "fox:rasengan" }[String(player.getProperty("fox:attacks"))]
    if (ownStrike && player.getComponent("minecraft:inventory")?.container?.getItem(player.selectedSlotIndex)?.typeId === ownStrike) return;
    if (player?.typeId === "minecraft:player" && target) dealDamage(player, target, COMBAT.punch, "punch", weaponDamage(player))
})



export function roundCeil(value, decimal) {
    let factor = 10 ** decimal;
    return Math.ceil(value * factor) / factor
}



