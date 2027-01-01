import asyncio
import logging
import multiprocessing as mp
import os
import signal
import sys
import time


def stuck(said):
    time.sleep(40)


def warm(proc):
    had = signal.getsignal(signal.SIGUSR1)
    print("PROBE before ours:", getattr(had, "__name__", had), flush=True)
    if os.environ["MODE"] != "old":
        from aule_agent import worker

        worker.prewarm(proc)
    if os.environ["MODE"] == "moved":
        os.dup2(os.open(os.devnull, os.O_WRONLY), 2)
    new = asyncio.new_event_loop

    def hangs():
        loop = new()
        loop.call_later(1, stuck, "zanahoria azul")
        return loop

    asyncio.new_event_loop = hangs


async def nothing(ctx): ...


async def main(context):
    from livekit.agents import Plugin
    from livekit.agents.ipc.job_proc_executor import ProcJobExecutor

    from aule_agent import worker  # noqa: F401

    ctx = mp.get_context(context)
    if context == "forkserver":
        ctx.set_forkserver_preload(
            [p.package for p in Plugin.registered_plugins]
            + ["livekit.agents.ipc._preload", "livekit.agents.ipc._preload_freeze"]
        )
    proc = ProcJobExecutor(
        initialize_process_fnc=warm,
        job_entrypoint_fnc=nothing,
        session_end_fnc=None,
        simulation_end_fnc=None,
        inference_executor=None,
        initialize_timeout=60,
        close_timeout=5,
        session_end_timeout=5,
        memory_warn_mb=0,
        memory_limit_mb=0,
        ping_interval=0.5,
        ping_timeout=3,
        high_ping_threshold=5,
        http_proxy=None,
        mp_ctx=ctx,
        loop=asyncio.get_running_loop(),
    )
    await proc.start()
    await proc.initialize()
    await proc.join()
    print("PROBE exit code", proc.exitcode, flush=True)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", stream=sys.stdout)
    asyncio.run(main(sys.argv[1]))
