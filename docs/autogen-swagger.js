import "dotenv/config";
import path from "node:path";
import fs from "node:fs";
import { createRequire } from "node:module";
import YAML from "yaml";

const require = createRequire(import.meta.url);
const swaggerAutogen = require("swagger-autogen")({ openapi: "3.0.0" });

const pkgPath = path.resolve(process.cwd(), "package.json");
const pkg = fs.existsSync(pkgPath) ? JSON.parse(fs.readFileSync(pkgPath, "utf8")) : {};

const doc = {
  info: {
    title: process.env.API_TITLE || pkg.name || "REST API Documentation",
    description: process.env.API_DESCRIPTION || pkg.description || "Auto-generated OpenAPI specification",
    version: pkg.version || "1.0.0",
  },
  servers: [
    {
      url: `${process.env.SCHEME || "http"}://${process.env.HOST || `localhost:${process.env.PORT || 3000}`}`,
    },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
      },
    },
  },
};

const jsonOutput = path.resolve(process.cwd(), "docs/swagger-output.json");
const yamlOutput = path.resolve(process.cwd(), "docs/openapi.yaml");
const endpointsFiles = [path.resolve(process.cwd(), "src/app.js")];

swaggerAutogen(jsonOutput, endpointsFiles, doc).then(() => {
  const jsonSpec = JSON.parse(fs.readFileSync(jsonOutput, "utf8"));
  fs.writeFileSync(yamlOutput, YAML.stringify(jsonSpec), "utf8");
  console.log("OpenAPI YAML generated at:", yamlOutput);
});
