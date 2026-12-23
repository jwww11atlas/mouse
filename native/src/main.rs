#![cfg_attr(not(test), windows_subsystem = "windows")]
mod input;
mod network;
mod state;
mod ui;
mod web;
use state::*;
use std::sync::{Arc, Mutex, mpsc};

fn launch(verify: bool, tray: bool) -> Result<(), String> {
    let instance = ui::Instance::create(verify)?;
    let Some(instance) = instance else {
        return Ok(());
    };
    let cfg = if verify {
        Config::default()
    } else {
        Config::load().map_err(
            |_| "Cannot unlock your Windows settings. Your pairing file was left unchanged.",
        )?
    };
    let (tx, rx) = mpsc::sync_channel(1);
    let driver = input::Driver::new().map_err(|_| "Could not start the button safety guard.")?;
    let shared = Arc::new(Mutex::new(Gate::new(cfg, Some(driver), tx)));
    let addr = if verify { 0 } else { 8765 };
    let socket = std::net::TcpListener::bind(("127.0.0.1", addr))
        .map_err(|_| "Port 8765 is unavailable. Close any other receiver first.")?;
    socket.set_nonblocking(true).map_err(|e| e.to_string())?;
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| e.to_string())?;
    let s = shared.clone();
    let (quit, shutdown) = tokio::sync::oneshot::channel();
    let worker = std::thread::spawn(move || {
        runtime.block_on(async move {
            let listener = tokio::net::TcpListener::from_std(socket).unwrap();
            let server = axum::serve(listener, web::app(s.clone()));
            tokio::select! {
                _=shutdown=>{},
                _=async{server.await}=>{s.lock().unwrap().stop=true;}
            }
        })
    });
    if !verify {
        let s = shared.clone();
        std::thread::spawn(move || network::run(s, rx));
        let s = shared.clone();
        std::thread::spawn(move || {
            loop {
                let active = {
                    let mut g = s.lock().unwrap();
                    if g.stop {
                        break;
                    }
                    g.watch();
                    g.socket.is_some()
                };
                std::thread::sleep(std::time::Duration::from_millis(if active {
                    100
                } else {
                    1000
                }));
            }
        });
    }
    let result = ui::run(&instance, shared.clone(), verify, tray);
    {
        let mut g = shared.lock().unwrap();
        g.stop = true;
        g.disconnect();
        g.wake();
    }
    let _ = quit.send(());
    let _ = worker.join();
    drop(shared.lock().unwrap().driver.take());
    result
}
fn main() {
    let args: Vec<_> = std::env::args().collect();
    if args.get(1).is_some_and(|v| v == "--guard") {
        input::guard();
        return;
    }
    let verify = args.iter().any(|v| v == "--verify");
    if let Err(e) = launch(verify, args.iter().any(|v| v == "--tray")) {
        if !verify {
            ui::error(&e)
        }
        std::process::exit(1)
    }
}
