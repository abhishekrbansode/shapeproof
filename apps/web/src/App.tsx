import { getEngineVersion } from "@shapeproof/core";

export function App() {
  return (
    <main>
      <h1>ShapeProof Studio</h1>
      <p>Engine version: {getEngineVersion()}</p>
    </main>
  );
}
