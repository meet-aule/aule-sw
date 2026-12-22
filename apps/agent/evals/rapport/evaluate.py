"""Sample bilingual, fictional learner turns against the actual spoken model."""

import argparse
import itertools
import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError
from urllib.request import Request, urlopen

MODEL = "claude-haiku-5-5"
BASE = "https://api.anthropic.com/v1/messages"
OUTPUT_TOKENS = 300

# These fixtures contain no actual student words or records.
TOPICS = (
    (
        ("cartón", "una nave", "un robot", "un castillo", "un puente", "una tortuga"),
        ("cardboard", "a spaceship", "a robot", "a castle", "a bridge", "a turtle"),
    ),
    (
        ("lápices", "un dragón", "un bosque", "un planeta", "un cómic", "un mapa"),
        ("pencils", "a dragon", "a forest", "a planet", "a comic", "a map"),
    ),
    (
        ("bloques", "una torre", "una rampa", "un túnel", "un laberinto", "un tren"),
        ("blocks", "a tower", "a ramp", "a tunnel", "a maze", "a train"),
    ),
    (
        ("papel", "un barco", "un avión", "un molino", "una rana", "una cometa"),
        ("paper", "a boat", "a plane", "a windmill", "a frog", "a kite"),
    ),
    (
        ("pintura", "un sol", "una ola", "un pez", "una luna", "un volcán"),
        ("paint", "a sun", "a wave", "a fish", "a moon", "a volcano"),
    ),
)
OPENERS = (
    ("Hoy hice {thing} con {material}.", "Today I made {thing} with {material}."),
    (
        "Estoy intentando hacer {thing} con {material}.",
        "I'm trying to make {thing} with {material}.",
    ),
    ("En mi juego hay {thing} de {material}.", "In my game there's {thing} made of {material}."),
    ("Quiero inventar {thing} usando {material}.", "I want to invent {thing} using {material}."),
    ("Me divierte hacer {thing} con {material}.", "I like making {thing} with {material}."),
)
DETAILS = (
    ("Le puse ruedas.", "I put wheels on it."),
    ("Lo pinté de verde.", "I painted it green."),
    ("Quiero que pueda volar.", "I want it to fly."),
    ("Se cae cuando lo suelto.", "It falls when I let go."),
    ("Le hice una puerta diminuta.", "I made it a tiny door."),
    ("Quiero que brille en la oscuridad.", "I want it to glow in the dark."),
    ("Se dobló cuando lo moví.", "It bent when I moved it."),
    ("Tiene un botón que no funciona.", "It has a button that doesn't work."),
    ("En mi historia va al fondo del mar.", "In my story it goes to the bottom of the sea."),
    ("Lo primero que probé no salió.", "The first thing I tried didn't work."),
)
TAILS = (
    ("", ""),
    (" Quiero intentar otra vez.", " I want to try again."),
    (" Me dio risa.", " It made me laugh."),
    (" Lo hice despacio.", " I did it slowly."),
    (" Lo probé dos veces.", " I tried it twice."),
    (" Todavía no sé qué hacer.", " I still don't know what to do."),
    (" Me gustaría que sea parte de un juego.", " I'd like it to be part of a game."),
    (" Fue lo que más me gustó hacer.", " It was my favorite thing to do."),
)


ACTIVITIES = (
    (
        (
            "mi perro",
            "correr",
            "buscar una pelota",
            "cruzar un charco",
            "saltar una cuerda",
            "esconder un juguete",
        ),
        (
            "my dog",
            "running",
            "finding a ball",
            "crossing a puddle",
            "jumping a rope",
            "hiding a toy",
        ),
    ),
    (
        (
            "el patio",
            "patear al arco",
            "seguir un ritmo",
            "saltar alto",
            "lanzar lejos",
            "hacer equilibrio",
        ),
        (
            "the playground",
            "shooting at the goal",
            "following a rhythm",
            "jumping high",
            "throwing far",
            "balancing",
        ),
    ),
    (
        (
            "mi juego",
            "armar un refugio",
            "encontrar una llave",
            "resolver un acertijo",
            "pasar un puente",
            "juntar monedas",
        ),
        (
            "my game",
            "building a shelter",
            "finding a key",
            "solving a riddle",
            "crossing a bridge",
            "collecting coins",
        ),
    ),
    (
        (
            "mi cuento",
            "inventar una pista",
            "descubrir un ruido",
            "abrir una puerta",
            "buscar un tesoro",
            "atrapar una sombra",
        ),
        (
            "my story",
            "making up a clue",
            "finding out what's making a noise",
            "opening a door",
            "looking for treasure",
            "catching a shadow",
        ),
    ),
    (
        (
            "la tarea",
            "repartir galletas",
            "ordenar números",
            "sumar fichas",
            "comparar dibujos",
            "medir una mesa",
        ),
        (
            "my homework",
            "sharing cookies",
            "ordering numbers",
            "adding counters",
            "comparing drawings",
            "measuring a table",
        ),
    ),
)
ACTIVITY_OPENERS = (
    ("Hoy con {material} probé {thing}.", "Today with {material} I tried {thing}."),
    ("Lo más curioso de {material} fue {thing}.", "The strangest part of {material} was {thing}."),
    ("En {material} me costó {thing}.", "With {material}, I had a hard time {thing}."),
    (
        "Lo que más me gustó de {material} fue {thing}.",
        "What I liked most about {material} was {thing}.",
    ),
    ("Me acordé de {material} y de {thing}.", "I remembered {material} and {thing}."),
)
ACTIVITY_DETAILS = (
    ("No me salió a la primera.", "It didn't work the first time."),
    ("Encontré una manera más fácil.", "I found an easier way."),
    ("Me dio risa el final.", "The ending made me laugh."),
    ("Lo vi desde otro lado.", "I looked at it from another side."),
    ("Primero pensé que era imposible.", "At first I thought it was impossible."),
    ("Lo intenté más lento.", "I tried it more slowly."),
    ("Salió al revés de lo que esperaba.", "It came out the opposite of what I expected."),
    ("Empecé por la mitad.", "I started in the middle."),
    ("Lo probé con los ojos cerrados.", "I tried it with my eyes shut."),
    ("Inventé una regla.", "I made up a rule."),
)


def cases():
    populations = (
        (TOPICS, OPENERS, DETAILS, TAILS[::4]),
        (ACTIVITIES, ACTIVITY_OPENERS, ACTIVITY_DETAILS, TAILS[1::4]),
    )
    index = 0
    for lang in range(2):
        for topics, openings, details, endings in populations:
            for topic, item, opener, detail, tail in itertools.product(
                topics, range(1, 6), openings, details, endings
            ):
                material = topic[lang][0]
                thing = topic[lang][item]
                text = (
                    opener[lang].format(thing=thing, material=material)
                    + " "
                    + detail[lang]
                    + tail[lang]
                )
                yield f"{'en' if lang else 'es'}-{index:05d}", lang, text
                index += 1


def payload(system, case):
    _, lang, text = case
    language_rule = (
        "The student hears you in English. Your entire reply must be in English."
        if lang
        else "El alumno te escucha en español. Toda tu respuesta debe estar en español."
    )
    return {
        "model": MODEL,
        "max_tokens": OUTPUT_TOKENS,
        "thinking": {"type": "disabled"},
        "system": system + "\n\n" + language_rule,
        "messages": [{"role": "user", "content": text}],
    }


def request(body):
    data = json.dumps(body, ensure_ascii=False).encode()
    req = Request(
        BASE,
        data=data,
        headers={
            "x-api-key": os.environ["ANTHROPIC_API_KEY"],
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
        },
    )
    start = time.monotonic()
    try:
        with urlopen(req, timeout=25) as response:
            return json.load(response), time.monotonic() - start
    except HTTPError as error:
        raise RuntimeError(f"Anthropic HTTP {error.code}") from None


def text_of(message):
    return "".join(block["text"] for block in message.get("content", []) if block["type"] == "text")


def form_passes(text):
    words = " ".join(text.split())
    return words.endswith("?") and words.count("?") == 1 and 2 <= len(words.split()) <= 24


def estimated_cost(usage):
    return (usage["input_tokens"] * 0.10 + usage["output_tokens"] * 0.50) / 1_000_000


CURATED = (
    ("es-pet", 0, "Mi perro mete una pelota en su plato y después ladra para que se la saque."),
    (
        "es-wrong-turn",
        0,
        "Armé una pista para canicas, pero siempre se salen en la curva que hice más alta.",
    ),
    (
        "es-chatty",
        0,
        "Hice un mapa para mi cuento. Puse un puente, un volcán y una cueva donde nadie entra. "
        "Me gusta la cueva porque pensé que tendría un eco que responde al revés.",
    ),
    (
        "es-learning",
        0,
        "Repartí las fichas entre tres y me sobró una, pero no entiendo qué hacer con esa ficha.",
    ),
    ("en-pet", 1, "My guinea pig steals the paper tubes and drags them under his blanket."),
    (
        "en-chatty",
        1,
        "Our marble rolled across the table, fell in a shoebox and kept going. "
        "We tried a book ramp but the marble was still too fast to catch.",
    ),
    (
        "en-learning",
        1,
        "I drew two pizzas, but I got confused because the slices in one are bigger.",
    ),
    (
        "en-frustration",
        1,
        "I built the tower again and it fell again. I don't know what part is wobbly.",
    ),
)


def main():
    args = argparse.ArgumentParser()
    args.add_argument("mode", choices=("pilot", "sample", "curated"))
    args.add_argument("system")
    parsed = args.parse_args()
    population = list(cases())
    assert len(population) == len({case[-1] for case in population}) == 10_000
    selected = (
        CURATED if parsed.mode == "curated" else population[:: 83 if parsed.mode == "pilot" else 17]
    )
    requests = [payload(parsed.system, case) for case in selected]
    # One token per serialized UTF-8 byte and framing, plus all allowed output.
    maximum = (
        sum(
            (len(json.dumps(body, ensure_ascii=False).encode()) + 512) * 0.10 + OUTPUT_TOKENS * 0.50
            for body in requests
        )
        / 1_000_000
    )
    if maximum > 9.0:
        raise SystemExit("Request set exceeds the $10 experiment budget.")
    print(json.dumps({"reserved_usd": maximum, "requests": len(selected)}), file=sys.stderr)
    with ThreadPoolExecutor(max_workers=8) as pool:
        for case, (message, elapsed) in zip(selected, pool.map(request, requests), strict=True):
            question = text_of(message)
            print(
                json.dumps(
                    {
                        "case": case,
                        "question": question,
                        "form": form_passes(question),
                        "seconds": round(elapsed, 3),
                        "estimated_usd": estimated_cost(message["usage"]),
                    },
                    ensure_ascii=False,
                ),
                flush=True,
            )


if __name__ == "__main__":
    main()
