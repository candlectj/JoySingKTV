use axum::{routing::get, Json, Router};
use serde_json::{json, Value};
use sqlx::SqlitePool;

#[derive(Clone)]
pub struct ServerState {
    pub db: SqlitePool,
}

pub fn build_router(state: ServerState) -> Router {
    Router::new()
        .route("/api/health", get(health_handler))
        .with_state(state)
}

async fn health_handler() -> Json<Value> {
    Json(json!({ "status": "ok" }))
}
