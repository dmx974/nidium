# Sourced by the scripts that run the frontend (tests/dom/run.sh, tests/webgl) : what differs from one
# platform to the other.
#   nidium_default : the executable of the frontend, from the root of the repository
#   nidium_args    : the arguments every run gets
#   python         : the name of Python 3
case "$(uname -s)" in
    Darwin)
        nidium_default=bin/nidium.app/Contents/MacOS/nidium
        # AppKit would offer to restore the windows of a run that was killed
        nidium_args="-ApplePersistenceIgnoreState YES"
        ;;
    MINGW*|MSYS*|CYGWIN*)
        nidium_default=bin/nidium.exe
        nidium_args=
        # Somebody works on the machine : the windows are never seen nor active, and nothing is heard
        NIDIUM_BACKGROUND=1
        export NIDIUM_BACKGROUND
        ;;
    *)
        nidium_default=bin/nidium
        nidium_args=
        ;;
esac

# Windows has no python3 : its Python 3 is python
python=python3
command -v python3 > /dev/null 2>&1 || python=python
