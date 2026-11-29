fn main() {
    // New migration files must also invalidate the embedded sqlx::migrate! list.
    println!("cargo:rerun-if-changed=migrations");
}
