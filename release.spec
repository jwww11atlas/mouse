# Both distributions use one dependency analysis and the same private controller.
analysis = Analysis(
    ["receiver/run.py"],
    datas=[("apps/controller/dist", "controller")],
    hiddenimports=[
        "uvicorn.protocols.websockets.websockets_sansio_impl",
        "uvicorn.protocols.http.h11_impl",
        "uvicorn.lifespan.on",
        "pystray._win32",
    ],
    excludes=["PIL.ImageMath", "PIL._imagingmath", "pytest", "pip_audit"],
)
if any("imagingmath" in entry[0].lower() for entry in analysis.binaries):
    raise ValueError("Unexpected ImageMath library")
pyz = PYZ(analysis.pure)
options = dict(console=False, icon=["receiver/icon.ico"], upx=False)
app = EXE(pyz, analysis.scripts, [], exclude_binaries=True, name="AtlasMouse", **options)
folder = COLLECT(app, analysis.binaries, analysis.datas, upx=False, name="AtlasMouse")
portable = EXE(pyz, analysis.scripts, analysis.binaries, analysis.datas, [], name="AtlasMouse-Windows", **options)
