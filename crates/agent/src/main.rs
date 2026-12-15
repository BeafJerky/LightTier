use std::io::{Read, Write};
use std::net::{IpAddr, SocketAddr, TcpStream};
use std::time::Duration;

use lighttier_agent::config::AgentConfig;

fn main() {
    let cmd = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "serve".to_string());
    let result = match cmd.as_str() {
        "serve" => run_serve(),
        "version" => {
            println!("lighttier-agent {}", env!("CARGO_PKG_VERSION"));
            Ok(())
        }
        "healthcheck" => healthcheck(),
        "print-setup-token" => print_setup_token(),
        "setup" => setup_from_stdin(),
        "reset-password" => reset_password(),
        other => {
            eprintln!("unknown command: {other}");
            eprintln!("usage: lighttier-agent [serve|version|healthcheck|print-setup-token|setup|reset-password]");
            std::process::exit(2);
        }
    };
    if let Err(err) = result {
        eprintln!("error: {err}");
        std::process::exit(1);
    }
}

fn run_serve() -> Result<(), Box<dyn std::error::Error>> {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?;
    rt.block_on(lighttier_agent::run_server())
}

fn healthcheck() -> Result<(), Box<dyn std::error::Error>> {
    let cfg = AgentConfig::from_env()?;
    let addr = if cfg.bind.ip().is_unspecified() {
        SocketAddr::new(IpAddr::V4(std::net::Ipv4Addr::LOCALHOST), cfg.bind.port())
    } else {
        cfg.bind
    };
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(3))?;
    stream.set_read_timeout(Some(Duration::from_secs(3)))?;
    write!(
        stream,
        "GET /api/v1/healthz HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n"
    )?;
    let mut buf = String::new();
    stream.read_to_string(&mut buf)?;
    if buf.starts_with("HTTP/1.1 200") || buf.starts_with("HTTP/1.0 200") {
        Ok(())
    } else {
        Err(format!(
            "unexpected response: {}",
            buf.lines().next().unwrap_or("")
        ))
        .map_err(Into::into)
    }
}

fn print_setup_token() -> Result<(), Box<dyn std::error::Error>> {
    let cfg = AgentConfig::from_env()?;
    let path = cfg.data_dir.join("state/setup-token");
    let token = std::fs::read_to_string(&path)?;
    println!("{}", token.trim());
    Ok(())
}

/// Non-interactive first-run setup: reads one line (the admin password) from
/// stdin and consumes `state/setup-token`. Idempotent on an initialized store.
fn setup_from_stdin() -> Result<(), Box<dyn std::error::Error>> {
    let cfg = AgentConfig::from_env()?;
    lighttier_agent::storage::bind_data_owner(&cfg.data_dir);
    lighttier_agent::storage::adopt_tree(&cfg.data_dir);
    let mut password = String::new();
    std::io::stdin().read_line(&mut password)?;
    let password = password.trim_end_matches(['\r', '\n']);
    if password.is_empty() {
        return Err(
            "empty password on stdin (pipe the password into `lighttier-agent setup`)".into(),
        );
    }
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    let store = rt.block_on(lighttier_agent::auth::AuthStore::load(&cfg))?;
    match rt.block_on(store.complete_setup(password)) {
        Ok(()) => {
            println!("administrator initialized");
            Ok(())
        }
        Err(lighttier_agent::error::ApiError::AlreadyInitialized) => {
            println!("administrator already initialized; nothing to do");
            Ok(())
        }
        Err(err) => Err(format!("{}: {}", err.code(), err.message()).into()),
    }
}

fn reset_password() -> Result<(), Box<dyn std::error::Error>> {
    let cfg = AgentConfig::from_env()?;
    lighttier_agent::storage::bind_data_owner(&cfg.data_dir);
    lighttier_agent::storage::adopt_tree(&cfg.data_dir);
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    let store = rt.block_on(lighttier_agent::auth::AuthStore::load(&cfg))?;
    let password = rpassword::prompt_password("New admin password: ")?;
    rt.block_on(store.reset_password(&password))
        .map_err(|err| format!("{}: {}", err.code(), err.message()))?;
    println!("password updated");
    Ok(())
}
