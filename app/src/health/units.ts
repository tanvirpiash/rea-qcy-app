/** Unit conversion for the goal and distance displays. */

const MI_PER_KM = 0.621371192237;

export const kmToMiles = (km: number): number => km * MI_PER_KM;
export const milesToKm = (miles: number): number => miles / MI_PER_KM;

export const celsiusToFahrenheit = (celsius: number): number => Math.trunc(celsius * 1.8 + 32);
