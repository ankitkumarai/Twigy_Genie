"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Clock, Loader2, X } from "lucide-react";
import { twiggyApi } from "../lib/api";
import type { DishItem, RestaurantItem } from "../lib/types";
import { useApp } from "./AppProvider";
import { DishCard, RestaurantCard } from "./Cards";
import {
  CategoryCarousel,
  FOOD_CATEGORIES,
  type AvailableFoodCategory,
  type FoodCategory,
} from "./CategoryCarousel";

const BUDGET_RANGES = [
  "100-200",
  "200-300",
  "300-400",
  "400-500",
] as const;

function parseBudgetFilter(raw: string): { minPrice?: number; maxPrice?: number; maxBudget?: number } {
  const cleaned = raw.replace(/[₹,\s]/g, "");
  if (!cleaned) return {};
  const rangeMatch = cleaned.match(/^(\d+)-(\d+)$/);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    if (Number.isFinite(a) && Number.isFinite(b) && b >= a) {
      return { minPrice: a, maxPrice: b };
    }
  }
  const singleMatch = cleaned.match(/^(\d+)$/);
  if (singleMatch) {
    const n = Number(singleMatch[1]);
    if (Number.isFinite(n) && n > 0) return { maxBudget: n };
  }
  return {};
}

export function RestaurantsCatalog() {
  const { user, guestCity, authLoading, searchQuery, setSearchQuery, addToCart } = useApp();
  const [cuisine, setCuisine] = useState("");
  const [categoryQuery, setCategoryQuery] = useState("");
  const [maxBudget, setMaxBudget] = useState("");
  const [budgetMenuOpen, setBudgetMenuOpen] = useState(false);
  const budgetRef = useRef<HTMLDivElement>(null);
  const [openOnly, setOpenOnly] = useState(false);
  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(null);
  const [availableCategories, setAvailableCategories] = useState<AvailableFoodCategory[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [restaurants, setRestaurants] = useState<RestaurantItem[]>([]);
  const [dishes, setDishes] = useState<DishItem[]>([]);
  const [dishTotal, setDishTotal] = useState(0);
  const [addingDishId, setAddingDishId] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  const trimmedQuery = searchQuery.trim();
  const prevQueryRef = useRef(trimmedQuery);

  useEffect(() => {
    if (!budgetMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (budgetRef.current && !budgetRef.current.contains(e.target as Node)) {
        setBudgetMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setBudgetMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [budgetMenuOpen]);

  const loadRestaurants = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const budgetParams = parseBudgetFilter(maxBudget);
      const hasBudgetFilter =
        budgetParams.minPrice !== undefined ||
        budgetParams.maxPrice !== undefined ||
        budgetParams.maxBudget !== undefined;
      const shouldShowDishes = hasBudgetFilter || trimmedQuery.length > 0;
      const effectiveQuery = trimmedQuery || categoryQuery || undefined;

      const sharedParams = {
        q: effectiveQuery,
        city: user ? undefined : guestCity,
        cuisine: cuisine || undefined,
        openOnly: openOnly || undefined,
        ...budgetParams,
      };

      const [res, dishRes] = await Promise.all([
        twiggyApi.searchRestaurants({ ...sharedParams, pageSize: 30 }),
        shouldShowDishes
          ? twiggyApi.searchDishes({
              ...sharedParams,
              sort: hasBudgetFilter ? "price_asc" : "rating_desc",
              pageSize: 24,
            })
          : Promise.resolve(null),
      ]);

      setRestaurants(res.items);
      setTotal(res.pagination.total);
      setDishes(dishRes?.items ?? []);
      setDishTotal(dishRes?.pagination.total ?? 0);
      setWarnings((res.warnings ?? []).map((w) => w.message));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load restaurants.");
    } finally {
      setLoading(false);
    }
  }, [trimmedQuery, categoryQuery, maxBudget, cuisine, openOnly, user, guestCity]);

  const handleAddDish = async (dish: DishItem) => {
    setAddingDishId(dish.id);
    try {
      await addToCart(dish.id, dish.name, 1);
    } finally {
      setAddingDishId(null);
    }
  };

  const handleSelectCategory = (category: FoodCategory) => {
    if (activeCategoryId === category.id) {
      setActiveCategoryId(null);
      setCuisine("");
      setCategoryQuery("");
      setOpenOnly(false);
      return;
    }
    setActiveCategoryId(category.id);
    if (trimmedQuery) setSearchQuery("");
    if (category.cuisine) {
      setCuisine(category.cuisine);
      setCategoryQuery("");
    } else if (category.q) {
      setCuisine("");
      setCategoryQuery(category.q);
    }
    setOpenOnly(true);
  };

  const handleClearCategory = () => {
    setActiveCategoryId(null);
    setCuisine("");
    setCategoryQuery("");
    setOpenOnly(false);
  };

  // Clear active craving category only when the user actually enters a new navbar search
  useEffect(() => {
    const prev = prevQueryRef.current;
    prevQueryRef.current = trimmedQuery;
    if (trimmedQuery.length > 0 && trimmedQuery !== prev) {
      setActiveCategoryId(null);
      setCuisine("");
      setCategoryQuery("");
    }
  }, [trimmedQuery]);

  const isLoggedIn = Boolean(user);
  const userProfileKey = user
    ? `${user.id}:${user.city}:${user.diet}:${[...user.allergens].sort().join(",")}`
    : `guest:${guestCity}`;

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    setCategoriesLoading(true);
    void Promise.all(
      FOOD_CATEGORIES.map(async (cat) => {
        try {
          const res = await twiggyApi.searchRestaurants({
            city: isLoggedIn ? undefined : guestCity,
            cuisine: cat.cuisine,
            q: cat.q,
            openOnly: true,
            pageSize: 1,
          });
          return { ...cat, openCount: res.pagination.total };
        } catch {
          return { ...cat, openCount: 0 };
        }
      }),
    ).then((results) => {
      if (cancelled) return;
      const present = results.filter((cat) => cat.openCount > 0);
      setAvailableCategories(present);
      setActiveCategoryId((prev) =>
        prev && !present.some((cat) => cat.id === prev) ? null : prev,
      );
      setCategoriesLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [authLoading, isLoggedIn, guestCity, userProfileKey]);

  useEffect(() => {
    const t = setTimeout(() => void loadRestaurants(), 180);
    return () => clearTimeout(t);
  }, [loadRestaurants]);

  const bp = parseBudgetFilter(maxBudget);
  const hasBudget =
    bp.minPrice !== undefined ||
    bp.maxPrice !== undefined ||
    bp.maxBudget !== undefined;
  const shouldShowDishesSection = hasBudget || trimmedQuery.length > 0;
  const rangeLabel =
    bp.minPrice !== undefined && bp.maxPrice !== undefined
      ? `₹${bp.minPrice}–₹${bp.maxPrice}`
      : hasBudget
        ? `under ₹${bp.maxBudget}`
        : "";

  const activeCityHeading = user
    ? `Restaurants in ${user.city}`
    : guestCity !== "all"
      ? `Restaurants in ${guestCity}`
      : "Explore Restaurants";

  return (
    <main className="page-container-wide">
      <div>
        <CategoryCarousel
          categories={availableCategories}
          loading={categoriesLoading}
          activeCategoryId={activeCategoryId}
          onSelectCategory={handleSelectCategory}
          onClear={handleClearCategory}
        />

        <div
          style={{
            marginBottom: "1rem",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-end",
            gap: "0.75rem",
            flexWrap: "wrap",
          }}
        >
          <div>
            <h1 style={{ margin: 0 }}>{activeCityHeading}</h1>
            {user && (
              <p style={{ margin: "0.2rem 0 0", fontSize: "0.82rem", color: "var(--text-muted)" }}>
                Showing {total} restaurant{total === 1 ? "" : "s"} matching your profile ({user.diet}
                {user.allergens.length > 0 ? `, no ${user.allergens.join(", ")}` : ""}) ·{" "}
                <Link href="/profile" style={{ color: "var(--brand)", fontWeight: 600 }}>
                  Edit preferences
                </Link>
              </p>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
            {trimmedQuery && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setSearchQuery("");
                  setActiveCategoryId(null);
                }}
                style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}
              >
                <X size={13} /> Clear search
              </button>
            )}
            <div
              ref={budgetRef}
              style={{
                position: "relative",
                display: "inline-flex",
                alignItems: "center",
                borderRadius: 999,
                border: hasBudget || budgetMenuOpen ? "1.5px solid var(--brand)" : "1px solid var(--border-strong)",
                background: hasBudget ? "#fff7ed" : "var(--surface)",
                padding: "0.15rem 0.45rem 0.15rem 0.72rem",
                boxShadow: "0 1px 2px rgba(15, 23, 42, 0.05)",
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  fontSize: "0.84rem",
                  fontWeight: 700,
                  color: hasBudget ? "var(--brand)" : "var(--text-muted)",
                  marginRight: "0.3rem",
                }}
              >
                ₹
              </span>
              <input
                type="text"
                className="no-spin"
                placeholder="Type budget or range"
                value={maxBudget}
                onFocus={() => setBudgetMenuOpen(true)}
                onChange={(e) => setMaxBudget(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === "Escape") setBudgetMenuOpen(false);
                }}
                aria-label="Budget range or max budget"
                style={{
                  border: "none",
                  outline: "none",
                  background: "transparent",
                  width: 142,
                  fontSize: "0.82rem",
                  fontWeight: 600,
                  color: "var(--text)",
                  padding: "0.26rem 0",
                }}
              />
              {maxBudget ? (
                <button
                  type="button"
                  onClick={() => setMaxBudget("")}
                  aria-label="Clear budget"
                  style={{
                    border: "none",
                    background: "transparent",
                    color: "var(--text-muted)",
                    display: "inline-flex",
                    alignItems: "center",
                    padding: "0.15rem",
                    cursor: "pointer",
                  }}
                >
                  <X size={13} />
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setBudgetMenuOpen((prev) => !prev)}
                aria-label="Toggle preset budget ranges"
                aria-expanded={budgetMenuOpen}
                style={{
                  border: "none",
                  background: "transparent",
                  color: "var(--text-muted)",
                  display: "inline-flex",
                  alignItems: "center",
                  padding: "0.15rem",
                  cursor: "pointer",
                }}
              >
                <ChevronDown
                  size={14}
                  style={{
                    transform: budgetMenuOpen ? "rotate(180deg)" : "none",
                    transition: "transform 0.15s ease",
                  }}
                />
              </button>

              {budgetMenuOpen && (
                <div
                  role="listbox"
                  aria-label="Preset budget ranges"
                  style={{
                    position: "absolute",
                    right: 0,
                    top: "calc(100% + 0.35rem)",
                    minWidth: 158,
                    background: "var(--surface)",
                    border: "1px solid var(--border)",
                    borderRadius: 10,
                    boxShadow: "0 8px 22px rgba(15, 23, 42, 0.13)",
                    padding: "0.25rem",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.08rem",
                    zIndex: 80,
                  }}
                >
                  <div
                    style={{
                      padding: "0.2rem 0.48rem 0.16rem",
                      fontSize: "0.62rem",
                      fontWeight: 700,
                      textTransform: "uppercase",
                      letterSpacing: "0.04em",
                      color: "var(--text-muted)",
                    }}
                  >
                    Quick ranges
                  </div>
                  {BUDGET_RANGES.map((range) => {
                    const selected = maxBudget.replace(/[₹,\s]/g, "") === range;
                    return (
                      <button
                        key={range}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => {
                          setMaxBudget(range);
                          setBudgetMenuOpen(false);
                        }}
                        className={`location-option ${selected ? "active" : ""}`}
                        style={{ padding: "0.3rem 0.48rem", fontSize: "0.78rem", borderRadius: 6 }}
                      >
                        <span>₹{range}</span>
                        {selected && <Check size={12} style={{ color: "var(--brand)" }} />}
                      </button>
                    );
                  })}
                  <div
                    style={{
                      borderTop: "1px solid var(--border)",
                      marginTop: "0.14rem",
                      padding: "0.26rem 0.48rem 0.16rem",
                      fontSize: "0.66rem",
                      color: "var(--text-muted)",
                      lineHeight: 1.25,
                    }}
                  >
                    Or type <strong>350</strong> / <strong>150-320</strong>
                  </div>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setOpenOnly((prev) => !prev)}
              aria-pressed={openOnly}
              aria-label="Show open restaurants only"
              className="btn btn-sm"
              style={{
                borderRadius: 999,
                padding: "0.42rem 0.9rem",
                border: openOnly ? "1.5px solid #16a34a" : "1px solid var(--border-strong)",
                background: openOnly ? "#f0fdf4" : "var(--surface)",
                color: openOnly ? "#15803d" : "var(--text-secondary)",
                fontWeight: 600,
                display: "inline-flex",
                alignItems: "center",
                gap: "0.4rem",
                boxShadow: "0 1px 2px rgba(15, 23, 42, 0.05)",
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  background: openOnly ? "#16a34a" : "#94a3b8",
                  display: "inline-block",
                }}
              />
              <Clock size={14} />
              <span>Open</span>
            </button>
          </div>
        </div>

        {warnings.map((w) => (
          <div key={w} className="alert alert-warn" style={{ marginBottom: "1rem" }}>
            {w}
          </div>
        ))}

        {error && (
          <div className="alert alert-error" role="alert" style={{ marginBottom: "1rem" }}>
            {error}
          </div>
        )}

        {loading ? (
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", padding: "2rem", color: "var(--text-muted)" }}>
            <Loader2 size={18} className="spin" /> Loading restaurants...
          </div>
        ) : (
          <>
            {shouldShowDishesSection && (
              <section style={{ marginBottom: "1.5rem" }} aria-label="Matching dishes">
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "baseline",
                    marginBottom: "0.65rem",
                    gap: "0.5rem",
                    flexWrap: "wrap",
                  }}
                >
                  <h2 style={{ margin: 0, fontSize: "1.1rem" }}>
                    {hasBudget && trimmedQuery
                      ? `Matching Dishes for “${trimmedQuery}” (${rangeLabel})`
                      : hasBudget
                        ? `Eligible Dishes (${rangeLabel})`
                        : `Matching Dishes for “${trimmedQuery}”`}
                  </h2>
                  <span style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                    {dishTotal} matching{dishTotal > dishes.length ? ` • showing first ${dishes.length}` : ""}
                  </span>
                </div>
                {dishes.length === 0 ? (
                  <div className="card" style={{ padding: "1.25rem", textAlign: "center", color: "var(--text-muted)", fontSize: "0.9rem" }}>
                    No matching dishes found with your current filters and safety profile.
                  </div>
                ) : (
                  <div className="card-grid">
                    {dishes.map((dish) => (
                      <DishCard
                        key={dish.id}
                        dish={dish}
                        onAdd={user ? (d) => void handleAddDish(d) : undefined}
                        adding={addingDishId === dish.id}
                      />
                    ))}
                  </div>
                )}
              </section>
            )}

            {restaurants.length === 0 ? (
              <div className="card" style={{ padding: "2.5rem", textAlign: "center", color: "var(--text-muted)" }}>
                No matching restaurants found with your current filters and safety profile.
              </div>
            ) : (
              <>
                {shouldShowDishesSection && (
                  <h2 style={{ margin: "0 0 0.65rem", fontSize: "1.1rem" }}>
                    Matching Restaurants ({total})
                  </h2>
                )}
                <div className="card-grid">
                  {restaurants.map((r) => (
                    <RestaurantCard key={r.id} restaurant={r} />
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </main>
  );
}
