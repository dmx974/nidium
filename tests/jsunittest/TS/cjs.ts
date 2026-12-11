interface Config {
    host: string;
    port: number;
}

enum Env {
    Dev = "dev",
    Prod = "prod",
}

function formatEndpoint(cfg: Config, env: Env = Env.Dev): string {
    return `${env}://${cfg.host}:${cfg.port}`;
}

module.exports = {
    Env,
    formatEndpoint,
};
