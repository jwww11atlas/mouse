fn main() {
    println!("cargo:rerun-if-changed=../apps/controller/dist");
    println!("cargo:rerun-if-changed=../receiver/icon.ico");
    println!("cargo:rerun-if-changed=app.rc");
    println!("cargo:rerun-if-changed=app.manifest");
    embed_resource::compile("app.rc", embed_resource::NONE)
        .manifest_required()
        .unwrap();
}
