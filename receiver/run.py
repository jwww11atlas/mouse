import sys

if __name__ == "__main__":
    if "--guard" in sys.argv:
        from atlas_mouse.windows import guard

        guard()
    else:
        from atlas_mouse.desktop import main

        main()
