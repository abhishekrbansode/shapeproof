#!/usr/bin/env node
import { getEngineVersion } from "@shapeproof/core";

const cliVersion = "0.1.0";

console.log(`ShapeProof CLI v${cliVersion} (engine v${getEngineVersion()})`);
console.log("Usage: shapeproof <command>");
console.log("Commands: diff, check, init, replay");
