"""What is said of the bars of a chart, read against the bars (``bars``): a
number given to a bar that does not have it, and every number near the name of
a bar that is no reading of it. Every chart and phrase here is invented."""

import pytest

from aule_agent import bars
from aule_agent.closing import SENTENCE

ROOMS = {
    "kind": "bar_chart",
    "title": "Libros leídos",
    "series": ["Salón A", "Salón B"],
    "bars": [{"label": "Libros", "values": [4, 2]}],
}
MONTHS = {
    "kind": "bar_chart",
    "title": "Libros leídos",
    "series": ["Salón A", "Salón B"],
    "bars": [{"label": "Abril", "values": [4, 2]}, {"label": "Mayo", "values": [6, 5]}],
}
CLASSES = {
    "kind": "bar_chart",
    "title": "Books read",
    "series": ["Class A", "Class B"],
    "bars": [{"label": "April", "values": [4, 2]}, {"label": "May", "values": [6, 5]}],
}
GIRLS = {
    "kind": "bar_chart",
    "series": ["Niñas", "Niños"],
    "bars": [{"label": "Abril", "values": [12, 9]}, {"label": "Mayo", "values": [7, 10]}],
}
ONE = {
    "kind": "bar_chart",
    "title": "Libros",
    "bars": [{"label": "Salón A", "value": 4}, {"label": "Salón B", "value": 2}],
}
FRUIT = {
    "kind": "bar_chart",
    "title": "Fruta favorita",
    "bars": [
        {"label": "Manzana", "value": 8},
        {"label": "Pera", "value": 3},
        {"label": "Uva", "value": 5},
    ],
}
DAYS = {"kind": "plot", "chart": "bar", "categories": ["Lun", "Mar"], "values": [2, 3]}
GOALS = {
    "kind": "bar_chart",
    "title": "Goles",
    "bars": [
        {"label": "Ana", "value": 3},
        {"label": "Luis", "value": 5},
        {"label": "Mar", "value": 1},
    ],
}
WATER = {
    "kind": "bar_chart",
    "title": "Litros de agua",
    "bars": [
        {"label": "Lunes", "value": 2.5},
        {"label": "Martes", "value": 1200},
        {"label": "Jueves", "value": 4},
    ],
}
PETS = {
    "kind": "bar_chart",
    "title": "Mascotas",
    "series": ["Perros", "Gatos"],
    "bars": [{"label": "3.er grado", "values": [5, 3]}, {"label": "4.º grado", "values": [6, 8]}],
}

WEEK = {
    "kind": "bar_chart",
    "title": "Libros leídos",
    "series": ["Salón A", "Salón B"],
    "bars": [
        {"label": "Lunes", "values": [4, 2]},
        {"label": "Martes", "values": [6, 5]},
        {"label": "Miércoles", "values": [3, 8]},
    ],
}
WEEKDAYS = {
    "kind": "bar_chart",
    "title": "Books read",
    "series": ["Class A", "Class B"],
    "bars": [
        {"label": "Monday", "values": [4, 2]},
        {"label": "Tuesday", "values": [6, 5]},
        {"label": "Wednesday", "values": [3, 8]},
    ],
}
SOLD = {
    "kind": "bar_chart",
    "title": "Frutas",
    "bars": [
        {"label": "Uvas", "value": 15},
        {"label": "Peras", "value": 9},
        {"label": "Kiwis", "value": 4},
    ],
}
SOLD_EN = {
    "kind": "bar_chart",
    "title": "Fruit sold",
    "bars": [{"label": "Grapes", "value": 15}, {"label": "Pears", "value": 9}],
}
UNTITLED = {
    "kind": "bar_chart",
    "bars": [{"label": "Ana", "value": 3}, {"label": "Luis", "value": 5}],
}
BY_DAY = {
    "kind": "bar_chart",
    "title": "Libros leídos",
    "series": ["Niños", "Niñas"],
    "bars": [{"label": "Lunes", "values": [4, 3]}, {"label": "Martes", "values": [6, 5]}],
}
BY_DAY_EN = {
    "kind": "bar_chart",
    "title": "Books read",
    "series": ["Boys", "Girls"],
    "bars": [{"label": "Monday", "values": [4, 3]}, {"label": "Tuesday", "values": [6, 5]}],
}
NO_TITLE = {key: value for key, value in BY_DAY.items() if key != "title"}
IN_ENGLISH = (CLASSES, WEEKDAYS, SOLD_EN, BY_DAY_EN)


def wrong(said, drawn, language=None):
    """The numbers the reply gives to bars that do not have them."""
    language = language or ("en" if drawn in IN_ENGLISH else "es")
    return [
        reading.said
        for sentence in SENTENCE.findall(said)
        for reading in bars.readings(sentence, drawn, language)
        if not reading.right
    ]


@pytest.mark.parametrize(
    ("drawn", "said"),
    [
        (ROOMS, "Sí, la barra naranja del Salón A llega a 7."),
        (ROOMS, "La barra naranja llega a 7."),
        (ROOMS, "El Salón A con 7 libros gana."),
        (ROOMS, "El Salón A leyó 7 libros."),
        (ROOMS, "Salón A: 7, Salón B: 2."),
        (ROOMS, "El Salón A tiene 7 y el Salón B tiene 2."),
        (ROOMS, "Exacto, llega a 7."),
        (ROOMS, "Muy bien, la naranja llega a siete."),
        (ROOMS, "Los 7 del Salón A y los 2 del Salón B."),
        (ROOMS, "Si el Salón A leyó 7 y el Salón B leyó 2, ¿cuántos más leyó el A?"),
        (ROOMS, "El Salón A leyó 7 libros, ¿cuántos más leyó que el Salón B?"),
        (CLASSES, "Class A read 7 in April."),
        (CLASSES, "Yes, the orange bar goes up to 7."),
        (CLASSES, "Right, Class A read 7 books in April, so how many more is that?"),
        (CLASSES, "The blue bar in May is at 9."),
        (CLASSES, "The orange bar for April shows seven."),
        (CLASSES, "In April, Class A has 7 and Class B has 2."),
        (MONTHS, "En abril, el Salón A leyó 7."),
        (MONTHS, "La barra azul de mayo llega a 4."),
        (MONTHS, "Sí, 7 libros del Salón A en abril."),
        (GIRLS, "Las niñas leyeron 15 en abril."),
        (GIRLS, "Abril: niñas 7, niños 9."),
        (ONE, "El Salón A tiene 7 libros."),
        (ONE, "El A tiene 7."),
        (FRUIT, "La manzana tiene 9."),
        (FRUIT, "La barra de la pera mide 4."),
        (FRUIT, "La uva llega hasta el 7."),
        (DAYS, "El lunes llega a 4."),
        (DAYS, "La barra de Lun llega a 4."),
        (ROOMS, "¿Ves que la barra naranja llega a 7?"),
        (ROOMS, "Como dijiste, la naranja llega a 7."),
        (ROOMS, "Tienes 7 en el Salón A."),
        (ROOMS, "La naranja marca 7, y la azul marca 2."),
        (ROOMS, "Perfecto: 7 del Salón A y 2 del Salón B."),
        (WATER, "El lunes llega a 3."),
        (WATER, "El jueves llega a 5 litros."),
        (GOALS, "Ana metió 4 goles."),
        (GOALS, "Sí, Luis metió 7."),
        (GOALS, "Ana con 3 y Luis con 7."),
        (ROOMS, "¡Eso! La barra naranja llega hasta el 7."),
        (ROOMS, "Correcto, el Salón A leyó siete libros."),
        (ROOMS, "Entonces tenemos 7 en el Salón A y 2 en el Salón B."),
        (ROOMS, "Ya sabemos que el Salón A leyó 7."),
        (ROOMS, "El Salón A tiene 7 libros y el Salón B tiene 2, ¿cuántos hay en total?"),
        (ROOMS, "La naranja está en 7."),
        (ROOMS, "La barra del Salón A, la naranja, llega a 7."),
        (ROOMS, "La barra naranja, que es la del Salón A, llega a 7."),
        (ROOMS, "El número sobre la barra naranja es 7."),
        (ROOMS, "Ahora, si el Salón A leyó 7 y el B leyó 2, ¿cuántos más leyó el A?"),
        (ROOMS, "La naranja es 7 y la azul es 2."),
        (ROOMS, "La altura de la barra naranja es 7."),
        (CLASSES, "Yes! The orange bar for Class A reaches 7."),
        (CLASSES, "So Class A read 7 books in April."),
        (CLASSES, "That's right, the orange bar in April is at 7."),
        (CLASSES, "Class A read 7, right?"),
        (CLASSES, "Since Class A read 7 and Class B read 2, how many more did Class A read?"),
        (CLASSES, "The number on top of the orange bar in April is 7."),
        (CLASSES, "You're right, Class A read 7 in April."),
        (CLASSES, "You got it, the orange bar is 7."),
        (CLASSES, "Good job, Class A has 7 books in April."),
        (FRUIT, "La uva tiene 6 votos."),
        (FRUIT, "La manzana, con 9 votos, es la favorita."),
        (GIRLS, "En mayo hay 8 niñas."),
        (GIRLS, "12 niñas y 15 niños en abril."),
    ],
)
def test_a_number_given_to_a_bar_that_does_not_have_it_is_wrong(drawn, said):
    assert wrong(said, drawn)


@pytest.mark.parametrize(
    ("drawn", "said"),
    [
        (ROOMS, "La barra naranja llega a 4."),
        (ROOMS, "El Salón A leyó 4 y el Salón B 2."),
        (ROOMS, "Juntos suman 6."),
        (ROOMS, "El Salón A leyó 2 más que el Salón B."),
        (ROOMS, "Dijiste 7, pero la barra naranja llega a otro número."),
        (ROOMS, "La barra naranja no llega a 7."),
        (ROOMS, "¿La barra naranja llega a 7?"),
        (ROOMS, "Si la barra naranja llegara a 7, ¿cuántos serían?"),
        (ROOMS, "¿Y si el Salón A tuviera 7?"),
        (ROOMS, "El Salón A no leyó 7, leyó 4."),
        (ROOMS, "El Salón A tiene 25 alumnos."),
        (ROOMS, "Mira bien: ¿a qué número llega la barra naranja?"),
        (ROOMS, "El 7 está más arriba que la barra naranja."),
        (ROOMS, "La barra naranja está casi a la mitad entre 0 y 8."),
        (ROOMS, "Para llegar a 7 le faltan 3 al Salón A."),
        (ROOMS, "La diferencia entre el Salón A y el Salón B es 2."),
        (ROOMS, "El Salón A leyó el doble: 2 por 2 es 4."),
        (ROOMS, "Entre los dos leyeron 6 libros."),
        (ROOMS, "Las dos barras suman 6."),
        (ROOMS, "Quita 2 del Salón A."),
        (ROOMS, "Imagina que el Salón A lee 7."),
        (ROOMS, "Leíste 7 en la barra naranja."),
        (ROOMS, "Tu respuesta para el Salón A fue 7."),
        (ROOMS, "Hay 2 barras: una naranja y una azul."),
        (ROOMS, "Hay 2 salones y 2 colores."),
        (ROOMS, "La línea del 7 queda encima de la barra naranja."),
        (ROOMS, "El Salón A leyó 3 libros más y ahora tiene 7."),
        (ROOMS, "Si el Salón A lee 3 más, llega a 7."),
        (CLASSES, "Class A read 4 in April."),
        (CLASSES, "The orange bar doesn't reach 7."),
        (CLASSES, "You said 7, but look at the orange bar again."),
        (CLASSES, "What if Class A had read 7?"),
        (CLASSES, "Does the orange bar reach 7?"),
        (CLASSES, "Class A read 2 more than Class B in April."),
        (CLASSES, "Together they read 6 in April."),
        (CLASSES, "In April and May, Class A read 10 in total."),
        (CLASSES, "Class B read 5 in May."),
        (CLASSES, "Class A is 1 ahead in May."),
        (CLASSES, "Is it 7 or 4?"),
        (CLASSES, "Class A read 4 books, and Class B read 2 books."),
        (MONTHS, "El Salón A leyó 6 en mayo y 4 en abril."),
        (MONTHS, "En mayo leyeron 11 entre los dos salones."),
        (MONTHS, "El Salón A leyó 10 en los dos meses."),
        (MONTHS, "La naranja llega a 4 en abril y a 6 en mayo."),
        (MONTHS, "El 7 de abril leyeron en el Salón A."),
        (GIRLS, "Abril: niñas 12, niños 9."),
        (GIRLS, "En mayo ganan los niños por 3."),
        (GIRLS, "Los niños leyeron 19 en total."),
        (GIRLS, "Abril tiene 30 días."),
        (GIRLS, "En abril leyeron 21."),
        (GIRLS, "Las niñas leyeron 3 más en abril."),
        (FRUIT, "A 8 niños les gusta la manzana."),
        (FRUIT, "La manzana es la más votada, con 8."),
        (FRUIT, "8 + 3 + 5 es 16."),
        (FRUIT, "La pera tiene 5 menos que la manzana."),
        (FRUIT, "Cada cuadrito vale 1."),
        (FRUIT, "La escala va de 0 a 10."),
        (FRUIT, "El eje llega a 10."),
        (DAYS, "La barra de Lun llega a 2."),
        (DAYS, "El martes tiene 3."),
        (ONE, "Pregunta 3: ¿cuánto leyó el Salón A?"),
        (ONE, "Vamos con la 5, la del Salón A."),
        (ROOMS, "Cuenta: 1, 2, 3, 4. Ahí llega la barra naranja."),
        (ROOMS, "Subió de 4 a 7."),
        (ROOMS, "A las 7 terminamos con el Salón A."),
        (WATER, "El lunes llega a 2.5 litros."),
        (WATER, "El martes llega a 1.200 litros."),
        (WATER, "El martes llega a 1200."),
        (WATER, "El lunes tomaron 2 litros y medio."),
        (WATER, "El lunes llega a 2 y medio."),
        (PETS, "En 3.er grado hay 5 perros."),
        (PETS, "Hay 8 gatos en 4.º grado."),
        (PETS, "En tercer grado hay 5 perros y 3 gatos."),
        (PETS, "En 3.º hay 8 mascotas."),
        (GOALS, "Ana metió 3 goles y Luis metió 5."),
        (GOALS, "Luis metió 2 goles más que Ana."),
        (GOALS, "Ana, vamos por la pregunta 4."),
        (GOALS, "Ana, tienes 10 años, ¿verdad?"),
        (GOALS, "Luis tiene 9 años."),
        (GOALS, "¿Cuántos goles más metió Luis que Ana? Cuenta de 3 a 5."),
        (GOALS, "Si a Luis le quitamos 3, quedan 2."),
        (GOALS, "5 menos 3 es 2, así que Luis metió 2 más."),
        (GOALS, "Luis necesita 5 goles más para llegar a 10."),
        (GOALS, "Luis llegó a 5 goles; con 5 más llega a 10."),
        (GOALS, "Entre Ana y Luis metieron 8 goles."),
        (GOALS, "Ana y Luis juntos metieron 8."),
        (GOALS, "Ana y Luis metieron 8 goles en total."),
        (GOALS, "Ana metió 3 de los 9 goles."),
        (GOALS, "De los 9 goles, Luis metió 5."),
        (GOALS, "En total hay 9 goles, y Luis metió más de la mitad."),
        (ROOMS, "El Salón A tiene 2 libros más, o sea 4."),
        (ROOMS, "Muy bien: 4 menos 2 es 2, el Salón A leyó 2 libros más."),
        (ROOMS, "El Salón B leyó 2, así que le faltan 2 para alcanzar al Salón A."),
        (ROOMS, "La barra naranja mide el doble: 2 veces la azul."),
        (ROOMS, "El Salón A tiene un libro más."),
        (ROOMS, "Cuéntame: ¿el Salón A leyó 4 o 7?"),
        (ROOMS, "Mira la línea del 7: ¿la toca la barra naranja?"),
        (ROOMS, "Yo veo que la barra naranja se queda antes del 7."),
        (ROOMS, "La barra naranja se detiene en el 4."),
        (ROOMS, "Fíjate en el número escrito sobre la barra naranja: no es 7."),
        (ROOMS, "El 7 no está sobre la barra naranja."),
        (ROOMS, "Escuché 7 para la barra naranja."),
        (ROOMS, "Pusiste 7 en la barra naranja."),
        (ROOMS, "Creo que leíste 7 en vez de 4."),
        (ROOMS, "Supongamos que el Salón A leyó 7."),
        (ROOMS, "Para que el Salón A llegue a 7 faltan 3."),
        (ROOMS, "Si subiera 3, la barra naranja mediría 7."),
        (ROOMS, "¿Cuánto falta para que la barra naranja llegue a 7?"),
        (ROOMS, "La barra naranja es la número 1."),
        (ROOMS, "La barra 1 es naranja."),
        (ROOMS, "El Salón A tiene 20 estudiantes y el Salón B tiene 22."),
        (ROOMS, "El Salón A prestó 3 libros al Salón B."),
        (ROOMS, "El Salón A compró 3 libros."),
        (ROOMS, "Los niños del Salón A tienen 9 años."),
        (ROOMS, "El Salón A leyó 4 libros en 2 semanas."),
        (ROOMS, "En 2 semanas el Salón A leyó 4 libros."),
        (ROOMS, "Son 4 del Salón A y 2 del Salón B, 6 en total."),
        (ROOMS, "4 del A más 2 del B son 6."),
        (ROOMS, "4 + 2 = 6 libros entre el Salón A y el Salón B."),
        (ROOMS, "El Salón A y el Salón B leyeron 6 libros."),
        (ROOMS, "Hay 2 libros de diferencia entre el Salón A y el Salón B."),
        (ROOMS, "El Salón A leyó 2 veces lo que leyó el B."),
        (ROOMS, "La barra naranja está 2 rayitas arriba de la azul."),
        (CLASSES, "Let's look at class A: how many books did it read, 4 or 7?"),
        (CLASSES, "You read 7, but check the orange bar again."),
        (CLASSES, "Class A has 25 students."),
        (CLASSES, "If Class A read 3 more, it would get to 7."),
        (CLASSES, "Class A read 4 books and Class B read 2, so that's 6 altogether."),
        (CLASSES, "Class A read 2 more books."),
        (CLASSES, "In May, there were 11 books read by both classes."),
        (CLASSES, "The orange bar isn't at 7."),
        (CLASSES, "Is the top of the orange bar at 7 or lower?"),
        (CLASSES, "The orange bar stops before 7."),
        (CLASSES, "The orange bar is one of 2 bars."),
        (CLASSES, "Look at the number on top of the orange bar in April."),
        (CLASSES, "Not quite: 7 is higher than the orange bar."),
        (CLASSES, "Class A read 6 in May, up from 4."),
        (CLASSES, "Class A went from 4 to 6."),
        (CLASSES, "From April to May, Class A gained 2."),
        (CLASSES, "May has 31 days."),
        (CLASSES, "You may have read 7."),
        (CLASSES, "You may see 7 on the side."),
        (CLASSES, "The orange bar may look like 7."),
        (CLASSES, "Class B read 3 fewer books than Class A read in total."),
        (CLASSES, "Class A read 1 more book in May."),
        (FRUIT, "La manzana, con 8 votos, es la favorita."),
        (FRUIT, "16 niños votaron en total."),
        (FRUIT, "La manzana tiene la mitad de los votos: 8 de 16."),
        (FRUIT, "3 niños eligieron pera."),
        (FRUIT, "La uva y la pera juntas suman 8."),
        (FRUIT, "La uva le gana a la pera por 2."),
        (FRUIT, "Tienes 3 manzanas y te doy 2."),
        (FRUIT, "La pera tiene menos de 5."),
        (FRUIT, "La uva tiene más de 3."),
        (GIRLS, "En abril, 12 niñas y 9 niños."),
        (GIRLS, "En mayo hay 7 niñas."),
        (GIRLS, "Entre abril y mayo, las niñas leyeron 19."),
        (GIRLS, "Las niñas bajaron 5 de abril a mayo."),
        (GIRLS, "Los niños subieron de 9 a 10."),
        (GIRLS, "En mayo leyeron 17: 7 las niñas y 10 los niños."),
        (GIRLS, "Abril tiene 21 y mayo 17."),
        (GIRLS, "El 12 es de las niñas de abril."),
        (DAYS, "Lunes 2 y martes 3."),
        (DAYS, "El lunes 5 de abril empezamos."),
        (DAYS, "El martes a las 4 seguimos."),
    ],
)
def test_a_true_reading_and_a_number_that_is_no_reading_are_left_alone(drawn, said):
    assert wrong(said, drawn) == []


# Regression: with three days on the chart, «7 el lunes» passed as Monday's 4 and
# Wednesday's 3, and the three days of room B, 15 in all, were called wrong.
@pytest.mark.parametrize(
    ("drawn", "said"),
    [
        (WEEK, "Sí, la barra naranja del Salón A llega a 7 el lunes, así que es la más alta."),
        (WEEK, "La gráfica muestra el Salón A con 7 libros el lunes."),
        (WEEK, "El Salón A leyó 7."),
        (WEEK, "El Salón A leyó 6 libros el lunes."),
        (WEEK, "La azul llega a 5 el lunes."),
        (WEEK, "El Salón B leyó 14 en total."),
        (WEEK, "El Salón A leyó 7 libros el lunes y 6 el martes."),
        (WEEK, "El lunes el Salón A leyó 7."),
        (WEEKDAYS, "Class A read 7 on Monday, so it is the tallest."),
        (WEEKDAYS, "The orange bar goes up to 7 on Monday."),
        (WEEKDAYS, "Class B read 14 in total."),
        (WEEKDAYS, "Class A has 6 books on Monday."),
        (SOLD, "Se vendieron 14 uvas."),
        (SOLD, "Sí, se vendieron 14 uvas y 9 peras."),
        (SOLD_EN, "They sold 14 grapes."),
        (WEEK, "El Salón A leyó 4 el lunes y 7 el martes."),
        (WEEKDAYS, "Class A read 4 on Monday and 7 on Tuesday."),
        (WEEK, "El Salón A leyó 7 el lunes y 13 en total."),
        (WEEK, "El Salón A leyó 8 en total."),
        (WEEK, "Los 7 libros del Salón A el lunes."),
        (UNTITLED, "Ana tiene 8."),
        (UNTITLED, "La barra de Ana llega a 8."),
    ],
)
def test_what_follows_the_number_says_which_bar_it_is_of(drawn, said):
    assert wrong(said, drawn)


@pytest.mark.parametrize(
    ("drawn", "said"),
    [
        (UNTITLED, "Ana tiene 8 canicas y regala 3."),
        (UNTITLED, "Ana tarda 26 horas y Luis 20."),
        (UNTITLED, "Ana tiene 3 y Luis 5."),
        (WEEK, "El Salón A leyó 4 el lunes."),
        (WEEK, "El Salón B leyó 15 en total."),
        (WEEK, "El Salón A leyó 13 en total."),
        (WEEK, "El Salón A leyó 13 del lunes al miércoles."),
        (WEEK, "Del lunes al martes el Salón A leyó 10."),
        (WEEK, "El Salón A leyó 10 entre el lunes y el martes."),
        (WEEK, "El Salón A leyó 10 el lunes y el martes."),
        (WEEK, "El lunes y el martes, el Salón A leyó 10."),
        (WEEK, "El Salón A leyó 10 en los dos primeros días."),
        (WEEK, "En total el Salón B leyó 2 más que el Salón A."),
        (WEEK, "La diferencia entre los totales del Salón B y el Salón A es 2."),
        (WEEK, "El Salón A leyó 4 libros el lunes y 6 el martes."),
        (WEEK, "El Salón A llega a 6 el martes, 2 más que el lunes."),
        (WEEK, "El Salón A leyó 4 el lunes, 6 el martes y 3 el miércoles: 13 en total."),
        (WEEK, "El lunes leyeron 6 entre los dos salones."),
        (WEEK, "El martes leyeron 11 en total."),
        (WEEK, "Los dos salones leyeron 28 libros en total."),
        (WEEK, "Si sumas los 3 días, el Salón B leyó 15."),
        (WEEK, "El Salón B leyó 7 libros el lunes y el martes juntos."),
        (WEEK, "El Salón A leyó 9 si juntamos martes y miércoles."),
        (WEEKDAYS, "Class B read 15 in total."),
        (WEEKDAYS, "Class A read 13 from Monday to Wednesday."),
        (WEEKDAYS, "Class A read 10 on Monday and Tuesday."),
        (WEEKDAYS, "Class A read 4 on Monday and 6 on Tuesday."),
        (WEEKDAYS, "Over the 3 days Class B read 15."),
        (WEEKDAYS, "Class A read 10 in the first 2 days."),
        (WEEKDAYS, "Class A read 10 through Tuesday."),
        (WEEK, "Hasta el martes, el Salón A leyó 10."),
        (WEEK, "El Salón A leyó 10 hasta el martes."),
        (SOLD, "Se vendieron 15 uvas."),
        (SOLD, "Se vendieron 6 uvas más que peras."),
        (SOLD, "Tienes 3 uvas y te comes 2."),
        (SOLD, "Se comieron 3 uvas, ¿cuántas quedan?"),
        (SOLD, "¿Se vendieron 14 uvas?"),
        (SOLD, "No se vendieron 14 uvas."),
        (SOLD, "Si se vendieran 14 uvas, serían menos."),
        (SOLD, "Ana comió 3 uvas."),
        (SOLD_EN, "They sold 15 grapes."),
        (SOLD_EN, "They sold 6 more grapes than pears."),
        (SOLD_EN, "I have 3 grapes."),
        (SOLD, "Dibuja 14 uvas."),
    ],
)
def test_what_several_bars_add_up_to_is_said_of_them(drawn, said):
    assert wrong(said, drawn) == []


# Regression: over the bars of «Niños» and «Niñas», what each child read was
# taken for a bar.
@pytest.mark.parametrize(
    ("drawn", "said"),
    [
        (BY_DAY, "Cada niño leyó dos libros."),
        (BY_DAY, "Si cada niña leyó 1 libro, fueron 3 niñas."),
        (BY_DAY, "Si cada niña leyó un libro, fueron 3 niñas."),
        (BY_DAY, "Cada uno de los niños leyó 2 libros."),
        (BY_DAY, "Cada niña con 2 libros."),
        (BY_DAY, "Los niños leyeron 2 libros cada uno."),
        (BY_DAY, "Los niños leyeron 2 cada uno."),
        (BY_DAY, "Un niño leyó 2 libros."),
        (BY_DAY, "Una niña leyó 2 libros."),
        (BY_DAY, "El niño que más leyó tiene 2 libros."),
        (BY_DAY, "Algunos niños leyeron 2 libros."),
        (BY_DAY, "2 niños leyeron 2 libros."),
        (BY_DAY, "Dos niñas leyeron 2 libros cada una."),
        (BY_DAY, "A cada niño le tocan 2 libros."),
        (BY_DAY, "Los lunes, cada niño leyó 2 libros."),
        (BY_DAY_EN, "Each boy read two books."),
        (BY_DAY_EN, "Every girl read 2 books."),
        (BY_DAY_EN, "If each girl read 1 book, there were 3 girls."),
        (BY_DAY_EN, "The boys read 2 books each."),
        (BY_DAY_EN, "One boy read 2 books."),
        (BY_DAY_EN, "A girl read 2 books."),
        (BY_DAY_EN, "Each of the boys read 2 books."),
        (BY_DAY_EN, "Some boys read 2 books."),
        (NO_TITLE, "Cada niño leyó dos libros."),
        (BY_DAY, "Los niños leyeron 4 el lunes."),
        (BY_DAY, "Los niños leyeron 10 en total."),
        (WEEK, "Cada salón leyó 5 libros."),
        (WEEK, "En promedio, cada alumno del Salón A leyó 2 libros."),
        (WEEKDAYS, "Each student in Class A read 2 books."),
        (BY_DAY, "Cada barra naranja es de los niños."),
    ],
)
def test_what_each_one_of_a_group_did_is_not_its_bar(drawn, said):
    assert wrong(said, drawn) == []


@pytest.mark.parametrize(
    ("drawn", "said"),
    [
        (BY_DAY, "Los niños leyeron 9 el lunes."),
        (BY_DAY_EN, "The boys read 9 on Monday."),
        (BY_DAY, "Los niños leyeron 9 libros."),
        (BY_DAY, "Las niñas con 9 libros el martes."),
        (BY_DAY_EN, "Girls read 9 books on Tuesday."),
        (BY_DAY, "El lunes, los niños leyeron 9 libros."),
        (BY_DAY, "La barra de los niños llega a 9."),
        (BY_DAY, "Cada día leyeron distinto: el lunes los niños leyeron 9."),
        (BY_DAY, "Sí, 9 niños el lunes."),
        (WEEKDAYS, "The orange one shows 7 on Monday."),
        (WEEKDAYS, "Yes, the blue one goes up to 7 on Monday."),
    ],
)
def test_the_whole_group_is_its_bar(drawn, said):
    assert wrong(said, drawn)


def test_a_name_that_may_be_two_bars_is_wrong_only_with_a_number_neither_has():
    def read(said):
        return [(len(reading.bars), reading.right) for reading in bars.readings(said, MONTHS, "es")]

    # Room A is a bar in April and another in May.
    assert read("El Salón A leyó 4.") == [(2, True)]
    assert read("El Salón A leyó 6.") == [(2, True)]
    assert read("El Salón A leyó 10.") == [(2, True)]
    assert read("El Salón A leyó 5.") == [(2, False)]
    assert read("En abril, el Salón A leyó 6.") == [(1, False)]


@pytest.mark.parametrize(
    "drawn",
    [
        None,
        {"kind": "table", "headers": ["Salón A"], "cells": [["4"]]},
        {**DAYS, "chart": "line"},
        # The student moves these bars: they do not stay as drawn.
        {**DAYS, "respond": {"mode": "values"}},
        # Bars named by a number are not told from their values.
        {"kind": "bar_chart", "bars": [{"label": "0", "value": 5}, {"label": "1", "value": 3}]},
    ],
)
def test_a_drawing_with_no_bars_to_hold_a_number_to_reads_nothing(drawn):
    assert bars.readings("La barra naranja del Salón A llega a 7.", drawn, "es") == []


def test_the_bars_are_told_with_their_colours_and_values():
    assert bars.told(bars.of(MONTHS)) == (
        "Abril: Salón A (orange) 4, Salón B (blue) 2; Mayo: Salón A (orange) 6, Salón B (blue) 5"
    )
    assert bars.told(bars.of(DAYS)) == "Lun 2, Mar 3"
    assert bars.told(bars.of(WATER)) == "Lunes 2.5, Martes 1200, Jueves 4"


@pytest.mark.parametrize(
    ("before", "language", "supposed"),
    [
        ("Imagina que el Salón A lee 3 libros más. Siete.", "es", True),
        ("Si el Salón A lee tres libros más, ¿cuántos tiene?", "es", True),
        ("¿Y si leyera más?", "es", True),
        ("Ahora otro ejemplo.", "es", True),
        ("What if Class A read 3 more?", "en", True),
        ("If Class A reads three more books, how many is that?", "en", True),
        ("¿Hasta qué número llega la barra naranja? Siete.", "es", False),
        ("Dime si el Salón A leyó más que el B.", "es", False),
        ("Sí, leyó 3 más. ¿Y la barra azul?", "es", False),
        ("Look at the orange bar. How high is it? Seven.", "en", False),
        ("Tell me if Class A read more books.", "en", False),
    ],
)
def test_what_is_supposed_first_is_about_other_bars(before, language, supposed):
    assert bars.supposes(before, language) is supposed


def sought(asked, drawn, language="es"):
    found = bars.asked_computation(asked, drawn, language)
    return found and found.expression


@pytest.mark.parametrize(
    ("asked", "drawn", "language", "expression"),
    [
        ("Si el Salón A leyera 2 libros más, ¿cuántos leería en total?", ROOMS, "es", "4 + 2"),
        ("Si el Salón A leyera dos más, ¿cuántos libros tendría?", ROOMS, "es", "4 + 2"),
        ("¿Cuántos libros leería el Salón A si leyera 2 más?", ROOMS, "es", "4 + 2"),
        ("Imagina que el Salón A lee 3 libros menos. ¿Cuántos tiene?", ROOMS, "es", "4 - 3"),
        ("¡Eso es! El Salón A leyó 4. Si leyera 2 más, ¿cuántos leería?", ROOMS, "es", "4 + 2"),
        ("Si en mayo el Salón B leyera 4 más, ¿cuántos leería?", MONTHS, "es", "5 + 4"),
        ("If Class A read 2 more books in May, how many would it read?", CLASSES, "en", "6 + 2"),
        ("How many would Class A have in April if it read 2 more?", CLASSES, "en", "4 + 2"),
    ],
)
def test_the_sum_a_question_asks_from_a_bar_is_worked_out(asked, drawn, language, expression):
    assert sought(asked, drawn, language) == expression


@pytest.mark.parametrize(
    "asked",
    [
        # It may be of every bar.
        "Si el Salón A leyera 2 libros más, ¿cuántos libros habría en total?",
        "Si el Salón A leyera 2 libros más, ¿cuántos leerían en total?",
        "Si el Salón A leyera 2 libros más, ¿cuántos leerían entre los dos salones?",
        # Told as so, it may compare two bars.
        "El Salón A leyó 2 libros más. ¿Cuántos leyó el Salón A?",
        "Si el Salón A leyera 2 libros más que el Salón B, ¿cuántos leería?",
        # Something else is asked, or more is told.
        "Si el Salón A leyera 2 libros más, ¿cuántos le faltarían para 10?",
        "Si el Salón A leyera 2 libros más, ¿leería más que el B?",
        "Si el Salón A leyera 2 libros más y luego 1 menos, ¿cuántos leería?",
        "Si cada niño del Salón A leyera 2 libros más, ¿cuántos leería?",
        "Si el Salón A tuviera 2 niños más, ¿cuántos libros leería?",
        "Si el Salón A leyera 2 veces más libros, ¿cuántos leería?",
        "Si el Salón A leyera el doble, ¿cuántos leería?",
        "Si el Salón A leyera 2 libros más, ¿cuántos leería? ¿Y el B?",
        "Si leyeran 2 libros más, ¿cuántos leerían?",
        # It no longer starts from the bar.
        "El Salón A donó 1 libro. Si leyera 2 más, ¿cuántos tendría?",
        "¿Cuántos libros leyó el Salón A?",
    ],
)
def test_a_question_that_may_ask_something_else_is_left_to_the_model(asked):
    assert sought(asked, ROOMS) is None


def test_what_a_question_comes_to_with_more_bars_is_known_too():
    found = bars.asked_computation(
        "Si el Salón A leyera 2 libros más, ¿cuántos leería en total?", ROOMS, "es"
    )
    assert found.alike == {8}


# --- what the student reads ----------------------------------------------------


def verdicts(drawn, asked, words, earlier=""):
    language = "en" if drawn in IN_ENGLISH else "es"
    read = bars.heard(words, asked, drawn, language, earlier=earlier)
    return [(reading.said, reading.right) for reading in read]


@pytest.mark.parametrize(
    ("drawn", "asked", "words", "read"),
    [
        (ROOMS, "¿Hasta qué número llega la barra naranja?", "7", [("7", False)]),
        (ROOMS, "¿Hasta qué número llega la barra naranja?", "Siete.", [("7", False)]),
        (ROOMS, "¿Hasta qué número llega la barra naranja?", "cuatro", [("4", True)]),
        (ROOMS, "¿Hasta qué número llega la barra naranja?", "Creo que llega a 7", [("7", False)]),
        (ROOMS, "¿Hasta qué número llega la barra naranja?", "son 4 libros", [("4", True)]),
        (ROOMS, "¿Hasta qué número llega la barra naranja?", "¿7?", [("7", False)]),
        (
            ROOMS,
            "¿Hasta qué número llega la barra naranja?",
            "la naranja llega a 7",
            [("7", False)],
        ),
        (ROOMS, "¿Hasta qué número llega la barra naranja?", "la azul llega a 2", [("2", True)]),
        (
            ROOMS,
            "¿Hasta qué número llega la barra naranja?",
            "la naranja 7 y la azul 2",
            [("7", False), ("2", True)],
        ),
        (ROOMS, "¿Hasta qué número llega la barra naranja?", "la naranja, 7", [("7", False)]),
        (
            ROOMS,
            "¿Hasta qué número llega la barra naranja?",
            "7, y la azul 2",
            [("7", False), ("2", True)],
        ),
        (ROOMS, "¿Hasta qué número llega la barra naranja?", "no sé", []),
        (ROOMS, "¿Hasta qué número llega la barra naranja?", "no llega a 7", []),
        (ROOMS, "¿Hasta qué número llega la barra naranja?", "4 o 7", []),
        (ROOMS, "¿Hasta qué número llega la barra naranja?", "tengo 7 años", []),
        (ROOMS, "Mira la barra naranja. ¿Hasta qué número llega?", "7", [("7", False)]),
        (ROOMS, "¿Cuántos libros leyó el Salón A?", "7", [("7", False)]),
        (ROOMS, "¿Cuántos libros leyó el Salón A?", "leyó 7", [("7", False)]),
        (ROOMS, "¿Cuántos libros más leyó el Salón A que el Salón B?", "3", []),
        (ROOMS, "¿Cuántos leyeron en total?", "7", []),
        (ROOMS, "¿Cuántos libros leyeron el Salón A y el Salón B juntos?", "7", []),
        (ROOMS, "¿Cuántos alumnos tiene el Salón A?", "25", []),
        (ROOMS, "¿Qué salón leyó más?", "el Salón A", []),
        (ROOMS, "¿Cuántos años tienes?", "7", []),
        (ROOMS, "¿Y la azul?", "2", []),
        (ROOMS, "Imagina que el Salón A lee 3 más. ¿Cuántos libros tiene el Salón A?", "7", []),
        (ROOMS, "La naranja llega a 4. ¿Cuánto es 4 más 2?", "7", []),
        (ROOMS, "", "la barra naranja llega a 7", [("7", False)]),
        (ROOMS, "", "leyeron 6 juntos el Salón A y el Salón B", []),
        (ROOMS, "¿Hasta qué número llega la barra naranja?", "4 más 2 es 6", []),
        (ROOMS, "¿Cuánto le falta al Salón B para alcanzar al Salón A?", "3", []),
        (MONTHS, "¿Cuántos libros leyó el Salón A en mayo?", "4", [("4", False)]),
        (MONTHS, "¿Cuántos libros leyó el Salón A en mayo?", "6", [("6", True)]),
        (MONTHS, "¿Cuántos libros leyó el Salón A?", "6", []),
        (MONTHS, "¿Cuántos libros leyó el Salón A?", "9", [("9", False)]),
        (
            MONTHS,
            "¿Cuántos libros leyó el Salón A en mayo?",
            "la naranja llega a 4",
            [("4", False)],
        ),
        (GIRLS, "¿Cuántas niñas hay en abril?", "9", [("9", False)]),
        (GIRLS, "En abril, ¿cuántos niños hay?", "9", [("9", True)]),
        (CLASSES, "How many books did Class A read in April?", "seven", [("7", False)]),
        (CLASSES, "How many books did Class A read in April?", "I think it's 4", [("4", True)]),
        (CLASSES, "What number does the orange bar reach in May?", "it's 6 books", [("6", True)]),
        (CLASSES, "How many more books did Class A read?", "2", []),
        (CLASSES, "Which class read more?", "Class A read 7 in April", [("7", False)]),
        (CLASSES, "How tall is the blue bar in April?", "It goes up to 2", [("2", True)]),
        (CLASSES, "How old are you?", "9", []),
        (FRUIT, "¿Cuántos votos tiene la pera?", "5", [("5", False)]),
        (FRUIT, "¿Cuántos niños eligieron pera?", "3 niños", [("3", True)]),
        (FRUIT, "¿Cuál es la fruta con más votos?", "8", []),
        (FRUIT, "¿Cuánto vale la barra de la uva?", "5", [("5", True)]),
        (GOALS, "¿Cuántos goles metió Ana?", "4 goles", [("4", False)]),
        (GOALS, "¿Cuántos goles metieron Ana y Luis?", "8", []),
        (WATER, "¿Cuántos litros hubo el lunes?", "2.5", [("2.5", True)]),
        (WATER, "¿Cuántos litros hubo el lunes?", "3", [("3", False)]),
    ],
)
def test_a_number_the_student_gives_to_a_bar_is_right_or_wrong_and_any_other_is_left(
    drawn, asked, words, read
):
    assert verdicts(drawn, asked, words) == read


@pytest.mark.parametrize(
    ("drawn", "earlier", "asked", "words", "read"),
    [
        (
            ROOMS,
            "¿Hasta qué número llega la barra naranja?",
            "¡Muy bien! ¿Y la azul?",
            "7",
            [("7", False)],
        ),
        (ROOMS, "¿Hasta qué número llega la barra naranja?", "¿Y la azul?", "2", [("2", True)]),
        (ROOMS, "¿Cuántos más leyó el Salón A?", "¿Y la azul?", "2", []),
        (MONTHS, "¿Cuántos leyó el Salón A en abril?", "Bien. ¿Y en mayo?", "5", [("5", False)]),
        (MONTHS, "¿Cuántos leyó el Salón A en abril?", "Bien. ¿Y en mayo?", "6", [("6", True)]),
        (MONTHS, "¿Cuántos leyó el Salón A en mayo?", "Bien. ¿Y el Salón B?", "2", [("2", False)]),
        (FRUIT, "¿Cuántos votos tiene la pera?", "¿Y la uva?", "5", [("5", True)]),
        (FRUIT, "¿Cuántos votos más tiene la pera?", "¿Y la uva?", "2", []),
        (
            CLASSES,
            "How many books did Class A read in April?",
            "Yes! And Class B?",
            "two",
            [("2", True)],
        ),
        (
            CLASSES,
            "How many books did Class A read in April?",
            "And what about the blue bar?",
            "7",
            [("7", False)],
        ),
    ],
)
def test_a_question_that_goes_on_from_another_asks_for_the_same_of_its_bar(
    drawn, earlier, asked, words, read
):
    assert verdicts(drawn, asked, words, earlier) == read


def test_the_model_reads_each_bar_with_its_own_number():
    asked = "¿Hasta qué número llega la barra naranja?"

    assert bars.verdict(bars.heard("siete", asked, ROOMS, "es")) == (
        "Checked against the chart on the screen. Wrong: they read 7, and it is Libros: "
        "Salón A (orange) 4. Do not confirm the wrong one: have them look at that bar again."
    )
    assert bars.verdict(bars.heard("cuatro", asked, ROOMS, "es")) == (
        "Checked against the chart on the screen. Right: Libros: Salón A (orange) 4. "
        "Tell them it is right."
    )


def test_what_the_student_says_of_each_one_is_no_reading_of_the_bar():
    asked = "¿Cuántos libros leyó cada niño?"

    assert verdicts(BY_DAY, asked, "2") == []
    assert verdicts(BY_DAY, asked, "cada niño leyó 2") == []
    assert verdicts(BY_DAY, "¿Cuántos libros leyeron los niños el lunes?", "2") == [("2", False)]
    assert verdicts(WEEK, "", "la naranja marca 7 el lunes") == [("7", False)]
