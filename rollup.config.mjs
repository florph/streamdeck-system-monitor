import commonjs from "@rollup/plugin-commonjs";
import nodeResolve from "@rollup/plugin-node-resolve";
import typescript from "@rollup/plugin-typescript";

const config = {
  input: "src/plugin.ts",
  output: {
    file: "com.sysmonitor.gauges.sdPlugin/bin/plugin.js",
    format: "esm",
    sourcemap: false,
  },
  plugins: [
    nodeResolve({
      browser: false,
      exportConditions: ["node"],
      preferBuiltins: true,
    }),
    commonjs(),
    typescript({
      tsconfig: "./tsconfig.json",
      compilerOptions: {
        noEmit: false,
      },
    }),
  ],
};

export default config;
