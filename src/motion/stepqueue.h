#ifndef StepQueue_h
#define StepQueue_h
#include <atomic>
#include <cstdint>

// Everything called by the interrupt is inlined into it, so it ends up in RAM with it
#define STEP_INLINE inline __attribute__((always_inline))

// Motor steps of the near future, in slices of equal duration. The main loop pushes slices and the
// timer interrupt takes them out tick by tick, spreading the steps of a slice evenly over it.
class StepQueue {
    public:
    static constexpr int TICKS_PER_SECOND = 40000;
    static constexpr int TICKS_PER_SLICE = 160;
    static constexpr double SLICE_SECONDS = double(TICKS_PER_SLICE) / TICKS_PER_SECOND;    // 4 ms
    // A step pulse takes two ticks, one high and one low
    static constexpr int MAX_STEPS_PER_SLICE = TICKS_PER_SLICE / 2 - 1;
    static constexpr uint32_t CAPACITY = 64;

    // Which motors to step in this tick and which way they turn
    struct Output {
        bool stepLeft, stepRight;
        bool leftForward, rightForward;
    };

    // Main loop only. Steps within +-MAX_STEPS_PER_SLICE. Check isFull() first.
    void push(int left, int right) {
        const uint32_t h = head.load(std::memory_order_relaxed);
        slices[h % CAPACITY] = {int16_t(left), int16_t(right)};
        head.store(h + 1, std::memory_order_release);
    }
    uint32_t size() const { return head.load() - tail.load(); }
    bool isFull() const { return size() == CAPACITY; }
    // True once the last step was made too
    bool isDone() const { return size() == 0 && !busy.load(); }

    // Interrupt only. False if there is nothing to do: all slices are used up.
    STEP_INLINE bool tick(Output &out) {
        if (ticksLeft == 0) {
            const uint32_t t = tail.load(std::memory_order_relaxed);
            if (t == head.load(std::memory_order_acquire)) {
                out.stepLeft = out.stepRight = false;
                busy.store(false, std::memory_order_release);
                return false;
            }
            // Before tail moves on, or the queue would look done for a moment
            busy.store(true, std::memory_order_release);
            const Slice slice = slices[t % CAPACITY];
            tail.store(t + 1, std::memory_order_release);
            out.leftForward = slice.left >= 0;
            out.rightForward = slice.right >= 0;
            left = slice.left >= 0 ? slice.left : -slice.left;
            right = slice.right >= 0 ? slice.right : -slice.right;
            // Starting half way centers the steps in the slice, which keeps them evenly spaced
            // across slices and leaves the direction time to settle before the first one
            leftSum = rightSum = TICKS_PER_SLICE / 2;
            ticksLeft = TICKS_PER_SLICE;
        }
        ticksLeft = ticksLeft - 1;
        leftSum += left;
        out.stepLeft = leftSum >= TICKS_PER_SLICE;
        if (out.stepLeft) leftSum -= TICKS_PER_SLICE;
        rightSum += right;
        out.stepRight = rightSum >= TICKS_PER_SLICE;
        if (out.stepRight) rightSum -= TICKS_PER_SLICE;
        return true;
    }

    private:
    struct Slice {
        int16_t left, right;
    };
    Slice slices[CAPACITY];
    std::atomic<uint32_t> head{0};
    std::atomic<uint32_t> tail{0};
    std::atomic<bool> busy{false};
    // Interrupt only
    int ticksLeft = 0;
    int left = 0, right = 0;
    int leftSum = 0, rightSum = 0;
};

#endif
