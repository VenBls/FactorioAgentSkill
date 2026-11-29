import { runTrainThroughput } from "../f22-green/verify-green.mjs";

function smeltingProfile(ore, product, targetPerMinute, recipes) {
  return {
    stages: [
      { role: "raw", name: "原料入料", item: ore },
      { role: "fuel", name: "燃料入料", item: "coal" },
      { role: "product", name: "精练出料", item: product },
    ],
    enabledRecipes: recipes,
    targetPerMinute,
    includeFurnaces: true,
  };
}

runTrainThroughput(process.argv.slice(2), {
  command: "examples/f23-smelting/verify-smelting-trains.mjs",
  profiles: {
    iron: smeltingProfile("iron-ore", "iron-plate", 1800, ["iron-plate"]),
    copper: smeltingProfile("copper-ore", "copper-plate", 1800, ["copper-plate"]),
    steel: {
      ...smeltingProfile("iron-ore", "steel-plate", 360, ["iron-plate", "steel-plate"]),
      // A whole number of 8-second smelting cycles keeps the average phase-independent.
      measureMinutes: 6,
    },
  },
});
