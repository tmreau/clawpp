// Hook de résolution pour les tests : les sources importent « ./x.js » (NodeNext), le fichier réel est « ./x.ts ».
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (e) {
      if (specifier.startsWith(".") && specifier.endsWith(".js")) return next(specifier.slice(0, -3) + ".ts", context);
      throw e;
    }
  },
});
