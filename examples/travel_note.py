"""Weather and an exchange rate for a trip. Needs no key."""
from needkit import need

place = need("place.find", {"query": "Hyderabad"})
now = need("weather.now", {"latitude": place["latitude"], "longitude": place["longitude"]})
rate = need("currency.rate", {"from": "USD", "to": "INR"})
print(f"{place['name']}: {now['temperature_c']} °C. 1 USD = {rate['rate']} INR")
