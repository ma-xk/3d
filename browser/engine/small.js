/** A small hole, for something this big: a seventh of its length, to two digits. */
export const smallHole = (size) => +(Math.max(...size) / 7).toPrecision(2);
